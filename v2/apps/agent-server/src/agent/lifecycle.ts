import { randomUUID } from 'node:crypto'
import type { AgentRequest, AgentResult, Run, RunStatus } from './types.js'
import type { Store } from './store.js'
import { check, validateRequest } from './validate.js'
import { settle } from './usage.js'
import { textOf } from './context.js'

export function admit(store: Store, q: AgentRequest) {
  validateRequest(q)
  return store.transaction(() => {
    const { submission: s } = q
    const prior = s && store.db.list('runs', { requestId: s.requestId })[0]
    if (prior) {
      check(prior.digest === s.digest, 'request_conflict', 409)
      return { run: prior, existing: true } as const
    }
    const thread = q.threadId ? store.require('threads', q.threadId) : null
    if (thread) {
      check(!s || thread.headRunId === s.expectedHead, 'head_conflict', 409)
      check(!store.active(thread.id), 'thread_busy', 409)
    }
    let previousRunId = thread?.headRunId ?? null,
      input = q.input ?? '',
      messages = q.messages ?? []
    if (s?.regenerateFrom && thread) {
      check(q.input === undefined && q.messages === undefined, 'regenerate_input')
      check(
        store.branch(thread.id, previousRunId, Infinity, s.regenerateFrom).at(-1) === s.regenerateFrom,
        'invalid_branch',
      )
      const target = store.require('runs', s.regenerateFrom)
      previousRunId = target.previousRunId
      input = target.input
      messages = target.messages
    }
    const agent = q.agentId ? store.require('agent_definitions', q.agentId) : null
    const model = store.require('model_configs', q.modelConfigId)
    check(!agent?.archived && !model.archived, 'archived', 409)
    const { credentialRef, ...config } = model.value
    const run: Run = {
      id: randomUUID(),
      threadId: thread?.id ?? null,
      previousRunId,
      requestId: s?.requestId ?? null,
      digest: s?.digest,
      expectedHead: thread?.headRunId,
      input,
      inputEntryId: input ? randomUUID() : undefined,
      messages,
      agentId: q.agentId ?? null,
      modelConfigId: q.modelConfigId,
      model: config,
      definition: agent?.value ?? q.definition!,
      revisions: { agent: agent?.revision ?? null, model: model.revision },
      createdAt: Date.now(),
      completedAt: null,
      status: 'running',
      usage: null,
      error: null,
      data: {},
    }
    store.db.write('runs', run)
    if (input)
      store.db.write('entries', {
        id: run.inputEntryId!,
        seq: 1,
        runId: run.id,
        timestamp: run.createdAt,
        type: 'message',
        message: { role: 'user', content: input, timestamp: run.createdAt },
      })
    store.emit(run, 'run.created', { requestId: run.requestId })
    return { run, existing: false, credentialRef } as const
  })
}
export function result(store: Store, id: string): AgentResult {
  const run = store.require('runs', id)
  const usageStatus = store.terminal(run)?.data.usageStatus as AgentResult['usageStatus'] | undefined
  check(run.status !== 'running' && usageStatus, 'not_settled', 409)
  const e = run.status === 'completed' ? store.db.lastMessage(id) : undefined
  return {
    runId: id,
    usageStatus,
    usage: run.usage,
    status: run.status,
    error: run.error,
    text: run.status === 'completed' && e?.type === 'message' ? textOf(e.message) : '',
  }
}
export function finish(store: Store, id: string, error: string | null, window?: Run['window']) {
  return store.transaction(() => {
    const run = store.require('runs', id)
    if (run.status !== 'running') return result(store, id)
    const events = store.db.settlementEvents(id)
    const attempts = events.filter((e) => e.type === 'model.started' || e.type === 'summary.started')
    const unresolved = new Set<string>()
    for (const e of events) {
      const key = e.data.assistantEntryId + '/' + String(e.data.callId)
      if (e.type === 'tool.started') unresolved.add(key)
      if (e.type === 'tool.ended') unresolved.delete(key)
    }
    const cancelled = events.some((e) => e.type === 'run.cancelling')
    const status: RunStatus = cancelled ? 'cancelled' : error ? 'failed' : 'completed'
    const { usage, usageStatus } = settle(
      store.db.usageFacts(id),
      attempts.length,
      attempts.some((e) => e.data.missingPrice === true),
      unresolved.size > 0 || events.some((e) => e.type === 'tool.unknown'),
      events.flatMap((e) =>
        e.type === 'summary.ended' && e.data.usage
          ? [e.data.usage as unknown as NonNullable<Run['usage']>]
          : [],
      ),
    )
    Object.assign(run, { status, usage, completedAt: Date.now(), error: cancelled ? 'cancelled' : error })
    if (status === 'completed' && run.threadId) {
      const t = store.require('threads', run.threadId)
      check(t.headRunId === run.expectedHead, 'stale_head', 409)
      if (window) run.window = window
      t.headRunId = id
      store.db.write('threads', t)
    }
    store.db.write('runs', run)
    if (unresolved.size) store.emit(run, 'tool.unknown', { calls: [...unresolved] })
    store.emit(run, 'run.' + status, { usageStatus, error: run.error })
    return result(store, id)
  })
}
export function recover(store: Store) {
  for (const r of store.db.list('runs', { status: 'running' })) finish(store, r.id, 'interrupted')
}
