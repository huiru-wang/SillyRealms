import { createHmac, randomBytes } from 'node:crypto'
import type { History, PublicEntry, RunView, Detail, View, Page, Thread } from '@sr/protocol'
import { aggregateUsage } from '../agent/usage.js'
import type { Entry, Run, RunRecord } from '../agent/types.js'
import type { Store, Notice, HistoryRow } from '../agent/store.js'
import { check } from '../agent/validate.js'
import { textOf } from '../agent/context.js'

function project(e: Entry): PublicEntry {
  const { id, seq, type, timestamp } = e
  const base = { id, seq, type, timestamp }
  if (e.type === 'compaction') return { ...base, summary: e.summary }
  const m = e.message
  const msg = { role: m.role, content: textOf(m) }
  if (m.role === 'toolResult')
    return {
      ...base,
      message: { ...msg, toolCallId: m.toolCallId, toolName: m.toolName, isError: m.isError },
    }
  if (m.role === 'assistant')
    return {
      ...base,
      message: {
        ...msg,
        stopReason: m.stopReason,
        calls: m.content.flatMap((c) =>
          c.type === 'toolCall' ? [{ name: c.name, id: c.id, args: c.arguments }] : [],
        ),
      },
    }
  return { ...base, message: msg }
}
export class Views {
  private secret = randomBytes(32)
  constructor(private store: Store) {}
  private sign(value: string) {
    return createHmac('sha256', this.secret).update(value).digest('base64url')
  }
  private encode(...values: string[]) {
    const body = Buffer.from(JSON.stringify(values)).toString('base64url')
    return body + '.' + this.sign(body)
  }
  private decode(cursor: string, target: string): string[] {
    const [body, sign] = cursor.split('.')
    check(sign === this.sign(body), 'cursor_expired', 409)
    const [id, ...values] = JSON.parse(Buffer.from(body, 'base64url').toString())
    check(id === target, 'cursor_scope')
    return values
  }
  page<T extends { id: string }>(name: string, rows: T[], cursor: string | null, limit: number): Page<T> {
    const next = cursor ? this.decode(cursor, name)[0] : undefined
    const start = next ? rows.findIndex((x) => x.id === next) : 0
    check(start >= 0, 'cursor_expired', 409)
    const more = rows[start + limit]
    return { items: rows.slice(start, start + limit), nextCursor: more ? this.encode(name, more.id) : null }
  }
  history(id: string, cursor: string | null, limit: number): History {
    const t = this.store.require('threads', id)
    const [head, next] = cursor ? this.decode(cursor, 'history/' + id) : [t.headRunId, t.headRunId]
    const ids = this.store.branch(id, next, limit + 1)
    const more = ids.length > limit ? ids.pop() : null
    const runs = this.store
      .batch(this.store.db.historyRows(ids))
      .map((record) => this.project(record, record.activity))
    return {
      runs: runs.reverse(),
      nextCursor: more ? this.encode('history/' + id, head!, more) : null,
      initialMessages: more ? undefined : t.initialMessages,
    }
  }
  runPage(threadId: string | null, cursor: string | null, limit: number) {
    const scope = 'runs/' + JSON.stringify(threadId)
    const before = cursor ? this.decode(cursor, scope)[0] : undefined
    const items = this.store.db.runPage(threadId, before, limit + 1)
    const more = items.length > limit
    if (more) items.pop()
    return { items, nextCursor: more ? this.encode(scope, items.at(-1)!.id) : null }
  }
  private single(run: Run, events = this.store.db.list('events', { runId: run.id })) {
    const usageStatus = events.find((e) => e.type === 'run.' + run.status)?.data
      .usageStatus as RunRecord['usageStatus']
    return this.project(
      { run, entries: this.store.db.list('entries', { runId: run.id }), usageStatus },
      events,
    )
  }
  private project(
    { run: r, entries, usageStatus }: Omit<RunRecord, 'run'> & { run: HistoryRow },
    events: Notice[],
  ): RunView {
    const {
      id,
      threadId,
      requestId,
      agentId,
      modelConfigId,
      previousRunId,
      createdAt,
      completedAt,
      status,
      input,
      usage,
      error,
      data,
    } = r
    let partialText = '',
      thinking = ''
    const toolCalls: RunView['toolCalls'] = []
    for (const e of events) {
      if (e.type === 'model.started') partialText = ''
      if (e.type === 'text.delta') partialText += e.data.text
      if (e.type === 'thinking.delta') thinking += e.data.text
      if (e.type === 'tool.started')
        toolCalls.push({
          assistantEntryId: String(e.data.assistantEntryId),
          callId: String(e.data.callId),
          name: String(e.data.name),
          status: 'running',
        })
      if (e.type === 'tool.ended') {
        const call = toolCalls.find(
          (c) => c.assistantEntryId === e.data.assistantEntryId && c.callId === e.data.callId,
        )
        if (call) call.status = e.data.isError ? 'error' : 'complete'
      }
    }
    if (status !== 'running')
      for (const call of toolCalls) if (call.status === 'running') call.status = 'unknown'
    return {
      runId: id,
      threadId,
      requestId,
      agentId,
      modelConfigId,
      previousRunId,
      createdAt,
      completedAt,
      status,
      input,
      usage,
      usageStatus,
      error,
      data,
      entries: entries.map(project),
      partialText: status === 'running' ? partialText : '',
      thinking,
      toolCalls,
    }
  }
  detail(id: string, inspect = false): Detail {
    const r = this.store.require('runs', id)
    const events = this.store.db.list('events', { runId: id })
    const ranges = r.snapshot?.ranges
    const messages = r.snapshot?.messages
    return {
      ...this.single(r, events),
      cursor: this.cursor(),
      diagnostics: inspect
        ? {
            revisions: r.revisions,
            agent: r.definition.name,
            model: r.model.name,
            aliases: r.snapshot?.aliases,
            tools: r.snapshot?.tools,
            ranges,
            messages: Array.isArray(messages)
              ? messages.map((m) =>
                  m.history
                    ? { role: 'history', ...m.history }
                    : 'opening' in m
                      ? { role: 'opening', index: m.opening }
                      : 'compactionId' in m
                        ? { role: 'summary', compactionId: m.compactionId }
                        : { role: m.role, text: textOf(m).slice(0, 240) },
                )
              : undefined,
            events,
          }
        : undefined,
    }
  }
  cursor() {
    return this.store.db.lastEvent()?.offset ?? 0
  }
  threads(cursor: string | null, limit: number): Page<Thread> {
    const before = cursor ? this.decode(cursor, 'threads')[0] : undefined
    const items = this.store.db.threadPage(before, limit + 1)
    const more = items.length > limit
    if (more) items.pop()
    return { items, nextCursor: more ? this.encode('threads', items.at(-1)!.id) : null }
  }
  view(id: string, limit: number): View {
    const t = this.store.require('threads', id)
    const active = this.store.active(id)
    const history = this.history(id, null, limit)
    const activeRun = active ? this.single(active) : null
    const latest = active ? undefined : this.store.db.runPage(id, undefined, 1)[0]
    const lastRun =
      activeRun ??
      (latest
        ? (history.runs.find((r) => r.runId === latest.id) ??
          this.single(this.store.require('runs', latest.id)))
        : null)
    let runs = 0,
      incomplete = false
    const meters = this.store.db.meters(id)
    function* values() {
      for (const m of meters) {
        runs++
        if (m.usageStatus !== 'complete') incomplete = true
        if (m.usage) yield m.usage
      }
    }
    const totals = { usage: aggregateUsage(values()), runs, incomplete }
    return {
      totals,
      threadId: id,
      headRunId: t.headRunId,
      cursor: this.cursor(),
      history,
      activeRun,
      lastRun,
    }
  }
}
