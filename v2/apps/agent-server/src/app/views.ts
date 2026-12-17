import { createHmac, randomBytes } from 'node:crypto'
import type { History, PublicEntry, RunView, Detail, View, Page, Thread } from '@sr/protocol'
import { aggregateUsage } from '../agent/usage.js'
import type { Entry, Run } from '../agent/types.js'
import type { Store } from '../agent/store.js'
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
    const runs: RunView[] = []
    let more: string | null = null
    for (const r of this.store.ancestors(id, next)) {
      if (runs.length === limit) {
        more = r.id
        break
      }
      runs.push(this.run(r))
    }
    return {
      runs: runs.reverse(),
      nextCursor: more ? this.encode('history/' + id, head!, more) : null,
      initialMessages: more ? undefined : t.initialMessages,
    }
  }
  run(r: Run): RunView {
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
    const { entries, usageStatus } = this.store.record(id)
    const events = this.store.db.list('events', { runId: id })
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
    const ranges = r.snapshot?.ranges
    const messages = r.snapshot?.messages
    return {
      ...this.run(r),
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
              ? messages.map((m) => ({ role: m.role, text: textOf(m).slice(0, 240) }))
              : undefined,
            events: this.store.db.list('events', { runId: id }),
          }
        : undefined,
    }
  }
  cursor() {
    return this.store.db.lastEvent()?.offset ?? 0
  }
  threads(): Thread[] {
    return this.store.db
      .list('threads')
      .reverse()
      .map(({ id, headRunId, createdAt }) => {
        const first = this.store.db.list('runs', { threadId: id }, 0, 1)[0]
        return { id, headRunId, createdAt, title: first?.input.trim().slice(0, 48) || '新对话' }
      })
  }
  view(id: string, limit: number): View {
    const t = this.store.require('threads', id)
    const active = this.store.active(id)
    const all = this.store.db.list('runs', { threadId: id })
    const latest = all.at(-1)
    const settled = all.filter((r) => r.status !== 'running')
    const totals = {
      usage: aggregateUsage(settled.flatMap((r) => (r.usage ? [r.usage] : []))),
      runs: settled.length,
      incomplete: settled.some((r) => this.store.terminal(r)?.data.usageStatus !== 'complete'),
    }
    return {
      totals,
      threadId: id,
      headRunId: t.headRunId,
      cursor: this.cursor(),
      history: this.history(id, null, limit),
      activeRun: active ? this.run(active) : null,
      lastRun: latest ? this.run(latest) : null,
    }
  }
}
