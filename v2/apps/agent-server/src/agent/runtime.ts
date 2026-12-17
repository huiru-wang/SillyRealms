import { randomUUID } from 'node:crypto'
import { runAgentLoop, type AgentEventSink, type StreamFn } from '@earendil-works/pi-agent-core'
import type { Message, Model, JsonObject } from '@earendil-works/pi-ai'
import { Store, type Notice } from './store.js'
import { admit, finish, result, recover } from './lifecycle.js'
import type {
  AgentDefinition,
  AgentRequest,
  AgentResult,
  ModelConfig,
  RunScope,
  ContextProvider,
  ToolDefinition,
  Run,
} from './types.js'
import { bind, registry, alias } from './tools.js'
import { build, textOf, type Budget, type Renderer } from './context.js'
import { summarize } from './summary.js'
import { check, Fault, freeze } from './validate.js'

export interface Binding {
  model: Model<string>
  stream: StreamFn
  apiKey?: string
  missingPrice?: boolean
  visibleThinking?: boolean
  count?: (messages: Message[]) => number
}
export interface Options {
  store?: Store
  agents?: AgentDefinition[]
  models?: ModelConfig[]
  tools?: ToolDefinition[]
  providers?: ContextProvider[]
  resolve: (m: ModelConfig, signal: AbortSignal) => Promise<Binding>
  render?: Renderer
  limits?: Partial<Omit<Budget, 'count'> & { turns: number; calls: number; toolMs: number; runMs: number }>
}
export function createAgentRuntime(options: Options) {
  const store = options.store ?? new Store()
  const tools = registry(options.tools ?? [])
  const limits = {
    maxInput: 100000,
    maxTotal: 250000,
    margin: 256,
    turns: 8,
    calls: 32,
    toolMs: 15000,
    runMs: 180000,
    ...options.limits,
  }
  const active = new Map<string, { controller: AbortController; task: Promise<AgentResult> }>()
  recover(store)
  for (const a of options.agents ?? []) store.save('agent_definitions', a)
  for (const m of options.models ?? []) store.save('model_configs', m)

  async function execute(run: Run, credentialRef: string, controller: AbortController) {
    const { signal } = controller
    const timeout = setTimeout(() => controller.abort('run_timeout'), limits.runMs)
    let error: string | null = null
    let window: Run['window']
    try {
      window = await loop(run, credentialRef, signal)
    } catch (e) {
      error = signal.aborted ? 'run_timeout' : e instanceof Fault ? e.message : 'execution_failed'
    } finally {
      clearTimeout(timeout)
    }
    return finish(store, run.id, error, window)
  }
  async function loop(run: Run, credentialRef: string, signal: AbortSignal) {
    signal.throwIfAborted()
    const binding = await options.resolve({ ...structuredClone(run.model), credentialRef }, signal)
    signal.throwIfAborted()
    const { model } = binding
    const { maxOutputTokens, temperature, thinkingLevel } = run.model.config
    check(model.maxTokens >= maxOutputTokens, 'maxOutputTokens')
    check(
      !thinkingLevel ||
        thinkingLevel === 'off' ||
        (model.reasoning && model.thinkingLevelMap?.[thinkingLevel] !== null),
      'thinkingLevel',
    )
    const { config, ...info } = run.model
    const scope: RunScope = Object.freeze({
      signal,
      runId: run.id,
      threadId: run.threadId,
      previousRunId: run.previousRunId,
      input: run.input,
      agent: freeze(run.definition),
      model: freeze(info),
      data: freeze(run.data),
    })
    const emit = (type: string, data: JsonObject = {}) => store.emit(run, type, data)
    const ctx = await build(
      run,
      scope,
      model,
      store,
      options.providers ?? [],
      options.render ??
        (async (s) => {
          check(!s.includes('<%'), 'renderer_missing')
          return s
        }),
      JSON.stringify([model.contextWindow, limits.maxInput, limits.margin, !!binding.count]),
    )
    signal.throwIfAborted()
    let window = ctx.window
    let pendingFloor = false
    let turn = 0,
      summaries = 0,
      calls = 0,
      seq = run.input ? 1 : 0,
      spent = 0,
      reserved = 0
    let assistantEntryId = '',
      final = false,
      ended = false
    let pending = new Map<string, { name: string; position: number }>()
    let fatal = false
    let received = false
    const bound = bind(
      scope,
      tools,
      limits.toolMs,
      (callId) => {
        check(!fatal && pending.has(callId), 'tool_mismatch')
        return { assistantEntryId, turnIndex: turn, position: pending.get(callId)!.position }
      },
      (callId) => {
        fatal = true
        emit('tool.unknown', { assistantEntryId, callId })
      },
    )
    const aliases = Object.fromEntries(run.definition.tools.map((id) => [alias(id), id]))
    store.transaction(() => {
      const row = store.require('runs', run.id)
      row.snapshot = { ...ctx.snapshot, aliases, tools: JSON.parse(JSON.stringify(bound)) }
      store.db.write('runs', row)
      emit('context.built', { nodes: run.definition.nodes.length })
      emit('tools.bound', { aliases })
    })
    const collect: AgentEventSink = async (event) => {
      if (!turn) return
      if (event.type === 'agent_end') {
        ended = true
        return
      }
      if (event.type === 'message_update') {
        const chunk = event.assistantMessageEvent
        if (chunk.type === 'text_delta') emit('text.delta', { turnIndex: turn, text: chunk.delta })
      }
      if (event.type === 'tool_execution_start') {
        signal.throwIfAborted()
        check(pending.has(event.toolCallId), 'unexpected_tool')
        emit('tool.started', { assistantEntryId, callId: event.toolCallId, name: event.toolName })
      }
      if (event.type !== 'message_end') return
      const message = event.message
      if (message.role === 'assistant') {
        check(!received, 'duplicate_response')
        received = true
      }
      if (message.role !== 'assistant' && message.role !== 'toolResult') return
      const id = randomUUID()
      store.transaction(() => {
        store.db.write('entries', {
          id,
          runId: run.id,
          timestamp: Date.now(),
          seq: ++seq,
          type: 'message',
          message,
        })
        ctx.generated(id, message)
        if (message.role === 'assistant') {
          if (pendingFloor && window) {
            window.firstKeptEntryId = id
            pendingFloor = false
          }
          assistantEntryId = id
          spent += message.usage?.totalTokens ?? reserved
          const batch = message.content.filter((c) => c.type === 'toolCall')
          calls += batch.length
          pending = new Map(batch.map((c, position) => [c.id, { name: c.name, position }]))
          fatal = calls > limits.calls || batch.length !== pending.size || batch.some((c) => !c.id)
          final = message.stopReason === 'stop' && !batch.length && !!textOf(message).trim()
          if (binding.visibleThinking)
            for (const c of message.content)
              if (c.type === 'thinking' && !c.redacted)
                emit('thinking.delta', { turnIndex: turn, text: c.thinking })
          emit('model.ended', {
            turnIndex: turn,
            assistantEntryId,
            stopReason: message.stopReason,
            reported: !!message.usage,
          })
        } else {
          check(pending.get(message.toolCallId)?.name === message.toolName, 'tool_mismatch')
          pending.delete(message.toolCallId)
          spent += message.usage?.totalTokens ?? 0
          emit('tool.ended', {
            assistantEntryId,
            callId: message.toolCallId,
            entryId: id,
            isError: message.isError,
            duration: message.durationMs ?? null,
          })
        }
      })
      check(!fatal, calls > limits.calls ? 'limit_exceeded' : 'tool_protocol')
    }
    let view: Message[] = []
    const count =
      binding.count ??
      ((messages: Message[]) => Buffer.byteLength(JSON.stringify(messages)) + 16 * messages.length)
    await runAgentLoop(
      ctx.prompts,
      { messages: [], tools: bound },
      {
        model,
        maxTokens: maxOutputTokens,
        ...(temperature === undefined ? {} : { temperature }),
        ...(thinkingLevel && thinkingLevel !== 'off' ? { reasoning: thinkingLevel } : {}),
        toolExecution: 'sequential',
        convertToLlm: () => view,
        prepareRequest: async ({ context }) => {
          signal.throwIfAborted()
          check(!fatal && !pending.size, 'tool_protocol')
          check(++turn + summaries <= limits.turns, 'limit_exceeded')
          received = false
          const budget = { ...limits, count }
          const fit = await ctx.fit(context.messages, budget, async (prior, removed, available) => {
            let reserve = 0
            return summarize(
              run,
              binding,
              signal,
              budget,
              prior,
              removed,
              available,
              (n) => {
                check(turn + ++summaries <= limits.turns, 'limit_exceeded')
                check(spent + n <= limits.maxTotal, 'token_limit')
                reserve = n
                emit('summary.started', {
                  turnIndex: turn,
                  reserved: n,
                  missingPrice: !!binding.missingPrice,
                })
              },
              (usage, stopReason) => {
                spent += usage?.totalTokens ?? reserve
                emit('summary.ended', {
                  turnIndex: turn,
                  stopReason,
                  usage: usage ? JSON.parse(JSON.stringify(usage)) : null,
                })
              },
            )
          })
          signal.throwIfAborted()
          view = fit.view
          reserved = fit.count + maxOutputTokens
          check(spent + reserved <= limits.maxTotal, 'token_limit')
          check(Buffer.byteLength(JSON.stringify(view)) <= 4 * 1024 * 1024, 'context_overflow')
          if ('first' in fit)
            store.transaction(() => {
              const id = randomUUID(),
                c = fit.compaction
              if (c)
                store.db.write('entries', {
                  id,
                  runId: run.id,
                  timestamp: Date.now(),
                  seq: ++seq,
                  type: 'compaction',
                  ...c,
                  firstKeptEntryId: c.firstKeptEntryId ?? id,
                })
              pendingFloor = !fit.first
              window = {
                key: ctx.key,
                firstKeptEntryId: fit.first ?? id,
                compactionId: c ? id : undefined,
                retainedInputEntryId: fit.retainedInputEntryId,
              }
              emit('context.compacted', {
                trimmed: fit.trimmed,
                turnIndex: turn,
                firstKeptEntryId: fit.first ?? null,
                compactionId: c ? id : null,
              })
            })
        },
      },
      collect,
      signal,
      (m, context, config) => {
        signal.throwIfAborted()
        emit('model.started', {
          turnIndex: turn,
          reserved,
          estimatedInput: reserved - maxOutputTokens,
          missingPrice: !!binding.missingPrice,
          counter: binding.count ? 'configured' : 'utf8-json-v1',
        })
        return binding.stream(m, context, { ...config, apiKey: binding.apiKey })
      },
    )
    signal.throwIfAborted()
    check(ended && final && !pending.size && !fatal, 'incomplete_response')
    return window
  }
  async function run(request: AgentRequest) {
    const a = admit(store, structuredClone(request))
    const id = a.run.id
    if (a.existing) return active.get(id)?.task ?? result(store, id)
    const controller = new AbortController()
    const task = Promise.resolve()
      .then(() => execute(a.run, a.credentialRef, controller))
      .finally(() => active.delete(id))
    active.set(id, { controller, task })
    return task
  }
  async function cancel(id: string) {
    const r = store.require('runs', id)
    const running = active.get(id)
    if (r.status === 'running' && running && !running.controller.signal.aborted) {
      store.emit(r, 'run.cancelling')
      running.controller.abort()
    }
    return r.status
  }
  return {
    run,
    cancel,
    subscribe: (fn: (e: Notice & JsonObject) => unknown) =>
      store.subscribe((e) => (e.runId ? fn({ ...e, ...e.data }) : undefined)),
    threads: {
      create: async () => store.createThread(),
      get: async (id: string) => store.db.read('threads', id) ?? null,
      history: async (id: string) => store.history(id),
    },
    runs: { get: async (id: string) => (store.db.read('runs', id) ? store.record(id) : null) },
    async stop() {
      const tasks = [...active.values()].map((v) => v.task)
      await Promise.all([...active.keys()].map(cancel))
      await Promise.allSettled(tasks)
    },
  }
}
export type AgentRuntime = ReturnType<typeof createAgentRuntime>
