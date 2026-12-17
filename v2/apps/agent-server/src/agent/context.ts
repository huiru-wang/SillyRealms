import type { Message, Model, JsonObject, JsonValue } from '@earendil-works/pi-ai'
import { readContext } from './history.js'
import type { ContextProvider, InputMessage, RunScope, Run } from './types.js'
import type { Store } from './store.js'
import { check, freeze, Fault } from './validate.js'
import { zero } from './usage.js'

export const textOf = (m: Message) =>
  typeof m.content === 'string'
    ? m.content
    : m.content.map((c) => (c.type === 'text' ? c.text : '')).join('')
export function asMessage(m: InputMessage, model: Model<string>): Message {
  const timestamp = Date.now()
  if (m.role === 'assistant')
    return {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      timestamp,
      content: [{ type: 'text', text: m.content }],
      usage: zero(),
      stopReason: 'stop',
    }
  return { role: m.role, content: m.content, timestamp }
}
export function modelView(m: Message): Message {
  if (m.role !== 'toolResult') return m
  const { details, usage, nestedCalls, ...rest } = m
  return {
    ...rest,
    content: m.content.map((c) =>
      c.type === 'text' && c.text.length > 16384
        ? { ...c, text: c.text.slice(0, 16384) + '…[truncated]' }
        : c,
    ),
  }
}
export type Renderer = (source: string, values: JsonObject, signal: AbortSignal) => Promise<string>
export type Budget = {
  maxInput: number
  maxTotal: number
  margin: number
  count: (messages: Message[]) => number
}
export function budgetLimit(window: number, output: number, b: Budget, strategy?: number) {
  return Math.min(window - output - b.margin, b.maxInput, strategy ?? Infinity)
}

export async function build(
  run: Run,
  scope: RunScope,
  model: Model<string>,
  store: Store,
  providers: ContextProvider[],
  render: Renderer,
  policy: string,
) {
  const { definition } = run
  const strategy = definition.contextStrategy
  const nodes = definition.nodes.filter((n) => n.enabled !== false)
  const { signal } = scope
  check(new Set(providers.map((p) => p.id)).size === providers.length, 'duplicate_provider')
  const variables: JsonObject = JSON.parse(
    JSON.stringify({ input: scope.input, messages: run.messages, agent: definition, model: scope.model }),
  )
  const sources: JsonObject = {}
  for (const p of providers) {
    signal.throwIfAborted()
    const values = await p.resolve(scope)
    check(values && typeof values === 'object' && !Array.isArray(values), 'invalid_provider.' + p.id)
    signal.throwIfAborted()
    for (const [k, v] of Object.entries(values)) {
      check(
        !(k in variables) && !['yaml', 'json', 'history', 'summary', 'include'].includes(k),
        'context_conflict.' + p.id + '.' + k,
      )
      const serialized = JSON.stringify(v)
      check(serialized !== undefined, 'invalid_provider.' + p.id)
      variables[k] = JSON.parse(serialized)
      sources[k] = p.id
    }
  }
  freeze(variables)
  const withHistory =
    strategy.maxHistoryRuns !== 0 && nodes.some((n) => n.type === 'history' && n.lastRuns !== 0)
  const extract = strategy.compression === 'extract'
  const historyLimit = Math.min(
    strategy.maxHistoryRuns ?? Infinity,
    Math.max(0, ...nodes.flatMap((n) => (n.type === 'history' ? [n.lastRuns ?? Infinity] : []))),
  )
  const rolling = strategy.compression === 'rolling_summary'
  const source = readContext(store, run, withHistory ? historyLimit : 0, policy)
  const { history, initial, checkpoint } = source
  const prompts: Message[] = [],
    ranges: { nodeId: string; type: string; start: number; end: number }[] = []
  const groups = new Map<Message, number>()
  const summaries = new Set<Message>()
  const add = (m: InputMessage) => prompts.push(asMessage(m, model))
  const refs = new Map<Message, string>()
  for (const node of nodes) {
    signal.throwIfAborted()
    const start = prompts.length
    if (node.type === 'template') {
      let content: string
      try {
        content = await render(node.content, variables, signal)
      } catch (e) {
        throw new Fault('template_failed.' + node.id + (e instanceof Fault ? '.' + e.message : ''))
      }
      if (content.trim()) add({ role: node.role, content })
    } else if (node.type === 'input' && run.input) add({ role: 'user', content: run.input })
    else if (node.type === 'messages') run.messages.forEach(add)
    else if (node.type === 'history' && withHistory && node.lastRuns !== 0) {
      const i = Math.max(
        0,
        history.length - Math.min(node.lastRuns ?? Infinity, strategy.maxHistoryRuns ?? Infinity),
      )
      if (i === 0)
        for (const m of initial) {
          add(m)
          groups.set(prompts.at(-1)!, -1)
        }
      for (let j = i; j < history.length; j++)
        for (const e of history[j]) {
          const m = structuredClone(e.message)
          if (m.role === 'system') {
            delete m.toolsAdded
            delete m.toolsRemoved
          }
          prompts.push(m)
          groups.set(m, j)
          refs.set(m, e.id)
        }
    } else if (node.type === 'summary' && (checkpoint || extract || rolling)) {
      add({ role: 'user', content: checkpoint?.summary ?? '' })
      summaries.add(prompts.at(-1)!)
    }
    ranges.push({ nodeId: node.id, type: node.type, start, end: prompts.length })
  }
  check(
    prompts.some((m) => textOf(m).trim()),
    'empty_context',
  )
  // A prompt snapshot stores each history range as a reference, never its transcript.
  // Keep adjacent or repeated History nodes distinct, even when their ranges overlap.
  const compact: JsonValue[] = []
  for (const range of ranges) {
    for (let i = range.start; i < range.end; i++) {
      const m = prompts[i]
      if (refs.has(m)) {
        const floor = source.window
        compact.push({
          history: {
            firstKeptEntryId: refs.get(m)!,
            head: run.previousRunId,
            count: range.end - i,
            ...(floor && floor.retainedInputEntryId === refs.get(m)
              ? {
                  firstKeptEntryId: floor.firstKeptEntryId,
                  retainedInputEntryId: floor.retainedInputEntryId,
                }
              : {}),
          },
        })
        break
      }
      if (summaries.has(m)) compact.push({ compactionId: checkpoint?.id ?? null })
      else if (run.previousRunId && groups.get(m) === -1) compact.push({ opening: i - range.start })
      else compact.push(JSON.parse(JSON.stringify(modelView(m))))
    }
  }
  const snapshot: JsonObject = {
    variables,
    sources,
    providerVersions: Object.fromEntries(providers.map((p) => [p.id, p.version ?? null])),
    ranges,
    messages: compact,
  }

  // Entries of the active Run are grouped by complete Pi tool exchanges. Never
  // remove its pending input or the assistant and results of the latest exchange.
  const batches: { id: string; messages: Message[] }[] = []
  function generated(id: string, message: Message) {
    if (message.role === 'assistant') batches.push({ id, messages: [] })
    const batch = batches.at(-1)!
    batch.messages.push(message)
    groups.set(message, history.length + batches.length - 1)
  }
  const protectedAt = history.findIndex((batch) => batch.some((e) => e.message.role === 'system'))
  const maxCut = initial.some((m) => m.role === 'system') ? -1 : protectedAt < 0 ? Infinity : protectedAt
  let cut = initial.length ? -1 : 0
  let summary = checkpoint?.summary ?? ''
  async function fit(
    messages: Message[],
    budget: Budget,
    summarize: (prior: string, removed: Message[], available: number) => Promise<string>,
  ) {
    const cap = budgetLimit(
      model.contextWindow,
      run.model.config.maxOutputTokens,
      budget,
      strategy.maxInputTokens,
    )
    const start = cut
    let last = Math.min(maxCut, history.length + Math.max(0, batches.length - 1))
    function project(at: number, text: string) {
      const view: Message[] = []
      for (const m of messages) {
        const idx = groups.get(m)
        if (idx !== undefined && idx < at) {
          check(m.role !== 'system', 'cannot_trim_instruction')
          continue
        }
        if (summaries.has(m)) {
          if (text) view.push({ role: 'user', content: text, timestamp: m.timestamp })
        } else view.push(modelView(m))
      }
      const count = budget.count(view)
      check(Number.isSafeInteger(count) && count >= 0, 'token_count_unavailable')
      return { view, count }
    }
    const before = project(cut, summary)
    check(
      before.view.some((m) => textOf(m).trim()),
      'empty_context',
    )
    if (before.count <= cap && (!rolling || before.count < Math.ceil(cap * 0.9) || cut === last))
      return { ...before, trimmed: 0 }
    // History can be the only enabled source. Keep the newest non-empty
    // group in that case, without inventing a mandatory input node.
    let fixed = project(last, '')
    while (last > start && !fixed.view.some((m) => textOf(m).trim())) fixed = project(--last, '')
    check(fixed.count <= cap, 'context_overflow')
    const target = rolling ? fixed.count + Math.floor((cap - fixed.count) * 0.6) : cap
    // Token counters need not be additive. Search by complete groups then verify
    // the actual assembled request, including repeated History/Summary nodes.
    function choose(end: number, limit: number) {
      let lo = start + 1,
        hi = end + 1
      while (lo < hi) {
        const mid = Math.floor((lo + hi) / 2)
        if (project(mid, '').count <= limit) hi = mid
        else lo = mid + 1
      }
      return lo
    }
    const priorEnd = Math.min(last, Math.max(start, history.length))
    let next = choose(priorEnd, rolling ? Math.floor((fixed.count + target) / 2) : cap)
    if (next > priorEnd) next = choose(last, rolling ? cap - 1 : cap)
    if (next > last && before.count <= cap) return { ...before, trimmed: 0 }
    check(next <= last, 'context_overflow')
    const priorSummary = summary
    const removed: Message[] = []
    function removeUntil(end: number) {
      for (; cut < end; cut++) {
        if (cut < 0) removed.push(...initial.map((m) => asMessage(m, model)))
        else if (cut < history.length) removed.push(...history[cut].map((e) => e.message))
        else removed.push(...batches[cut - history.length].messages)
      }
    }
    removeUntil(next)
    if (rolling) {
      const tail = project(cut, '').count
      const room = Math.min(cap, before.count - 1) - tail
      if (room <= 0 && before.count <= cap) {
        cut = start
        return { ...before, trimmed: 0 }
      }
      check(room > 0, 'summary_capacity_exceeded')
      summary = await summarize(summary, removed, target > tail ? Math.min(room, target - tail) : room)
    }
    let result
    do {
      if (extract) {
        const text = [
          priorSummary,
          ...removed.filter((m) => ['user', 'assistant'].includes(m.role)).map(textOf),
        ]
          .filter(Boolean)
          .join('\n')
        const chars = Math.max(1, Math.floor((strategy.excerptTokens ?? 256) / 8))
        summary =
          '[1–' +
          cut +
          '] ' +
          (text.length <= chars * 2 ? text : text.slice(0, chars) + ' … ' + text.slice(-chars))
      }
      result = project(cut, summary)
      if (result.count <= cap) break
      check(!rolling, 'summary_capacity_exceeded')
      check(cut < last, 'context_overflow')
      removeUntil(cut + 1)
    } while (true)
    check(!rolling || result.count < before.count, 'summary_capacity_exceeded')
    check(
      result.view.some((m) => textOf(m).trim()),
      'empty_context',
    )
    const live = cut > history.length
    const first = live
      ? batches[cut - history.length].id
      : (history[cut]?.[0].id ?? run.inputEntryId ?? batches[0]?.id)
    const retainedInputEntryId = live ? run.inputEntryId : undefined
    const compaction =
      extract || rolling
        ? {
            summary,
            tokensBefore: before.count,
            retainedInputEntryId,
            firstKeptEntryId: extract && !live && cut === history.length ? undefined : first,
          }
        : undefined
    return { ...result, trimmed: cut - start, compaction, first, retainedInputEntryId }
  }
  return { prompts, snapshot, fit, generated, window: source.window, key: source.key }
}
