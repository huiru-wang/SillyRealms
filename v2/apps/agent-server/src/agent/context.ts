import type { Message, Model, JsonObject, JsonValue } from '@earendil-works/pi-ai'
import type { ContextProvider, InputMessage, RunScope, Run, CompactionEntry } from './types.js'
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
) {
  const { definition, threadId, previousRunId } = run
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
  const history =
    threadId && previousRunId && withHistory ? store.history(threadId, previousRunId, historyLimit) : []
  const initial =
    threadId && withHistory && !history[0]?.run.previousRunId
      ? store.require('threads', threadId).initialMessages
      : []
  let checkpoint: CompactionEntry | undefined
  if (threadId && previousRunId && nodes.some((n) => n.type === 'summary')) {
    for (const prior of store.ancestors(threadId, previousRunId)) {
      if (JSON.stringify(prior.definition.contextStrategy) !== JSON.stringify(strategy)) break
      checkpoint = store.db
        .list('entries', { runId: prior.id })
        .reverse()
        .find((e) => e.type === 'compaction')
      if (checkpoint) break
    }
  }
  let boundary = 0
  if (checkpoint && history.length) {
    const c = checkpoint
    boundary =
      c.firstKeptEntryId === c.id
        ? history.findIndex((h) => h.run.id === c.runId)
        : history.findIndex((h) => h.entries.some((e) => e.id === c.firstKeptEntryId))
    if (boundary < 0) {
      checkpoint = undefined
      boundary = 0
    }
  }
  const prompts: Message[] = [],
    ranges: JsonValue[] = []
  const groups = new Map<Message, number>()
  const summaries = new Set<Message>()
  const add = (m: InputMessage) => prompts.push(asMessage(m, model))
  let first = history.length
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
        boundary,
        0,
        history.length - Math.min(node.lastRuns ?? Infinity, strategy.maxHistoryRuns ?? Infinity),
      )
      first = Math.min(first, i)
      if (i === 0)
        for (const m of initial) {
          add(m)
          groups.set(prompts.at(-1)!, -1)
        }
      for (let j = i; j < history.length; j++)
        for (const e of history[j].entries) {
          if (e.type !== 'message') continue
          const m = structuredClone(e.message)
          if (m.role === 'system') {
            delete m.toolsAdded
            delete m.toolsRemoved
          }
          prompts.push(m)
          groups.set(m, j)
        }
    } else if (node.type === 'summary' && (checkpoint || extract)) {
      add({ role: 'user', content: checkpoint?.summary ?? '' })
      summaries.add(prompts.at(-1)!)
    }
    ranges.push({ nodeId: node.id, type: node.type, start, end: prompts.length })
  }
  check(
    prompts.some((m) => textOf(m).trim()),
    'empty_context',
  )
  const snapshot: JsonObject = {
    variables,
    sources,
    providerVersions: Object.fromEntries(providers.map((p) => [p.id, p.version ?? null])),
    ranges,
    messages: JSON.parse(JSON.stringify(prompts.map(modelView))),
  }
  const excerpt = (end: number) => {
    const source = history
      .slice(0, end)
      .flatMap((h) =>
        h.entries.flatMap((e) =>
          e.type === 'message' && ['user', 'assistant'].includes(e.message.role) ? [textOf(e.message)] : [],
        ),
      )
      .join('\n')
    const chars = Math.max(1, Math.floor((strategy.excerptTokens ?? 256) / 8))
    const text = source.length <= chars * 2 ? source : source.slice(0, chars) + ' … ' + source.slice(-chars)
    return '[1–' + end + '] ' + text
  }
  // Pi retains prompt message identities except for a system message with tool declarations.
  // Project from the original prompt on every turn so trimming never mutates stored history.
  let cut = first
  let droppedOpening = false
  let summary = checkpoint?.summary ?? ''
  function fit(messages: Message[], budget: Budget, spent: number) {
    const output = run.model.config.maxOutputTokens
    const cap = budgetLimit(model.contextWindow, output, budget, strategy.maxInputTokens)
    const beforeCut = cut
    let before = 0
    while (true) {
      const view: Message[] = []
      for (const m of messages) {
        const idx = groups.get(m)
        if (idx !== undefined && (idx < 0 ? droppedOpening : idx < cut)) {
          check(m.role !== 'system', 'cannot_trim_instruction')
          continue
        }
        if (summaries.has(m)) {
          if (summary) view.push({ role: 'user', content: summary, timestamp: m.timestamp })
        } else view.push(modelView(m))
      }
      const count = budget.count(view)
      check(Number.isSafeInteger(count) && count >= 0, 'token_count_unavailable')
      if (!before) before = count
      if (count <= cap && view.length && view.some((m) => textOf(m).trim())) {
        check(spent + count + output <= budget.maxTotal, 'token_limit')
        const trimmed = cut - beforeCut
        const compaction =
          trimmed && extract
            ? {
                summary,
                tokensBefore: before,
                firstKeptEntryId: history[cut]?.entries.find((e) => e.type === 'message')?.id,
              }
            : undefined
        return { view, count, trimmed, compaction }
      }
      if (!droppedOpening && initial.length) {
        droppedOpening = true
        continue
      }
      check(cut < history.length, 'context_overflow')
      cut++
      if (extract) summary = excerpt(cut)
    }
  }
  return { prompts, snapshot, fit }
}
