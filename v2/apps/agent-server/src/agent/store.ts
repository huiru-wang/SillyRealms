import { randomUUID } from 'node:crypto'
import type { JsonObject } from '@earendil-works/pi-ai'
import type {
  AgentDefinition,
  ModelConfig,
  Run,
  Entry,
  Thread,
  RunRecord,
  UsageStatus,
  ContextWindow,
  MessageEntry,
} from './types.js'
import type { UsageFact } from './usage.js'
import { check, key, validateAgent, validateModel } from './validate.js'

export type Revision<T> = { id: string; value: T; revision: number; archived: boolean }
export type Notice = {
  id: string
  offset: number
  runSeq: number
  runId: string | null
  threadId: string | null
  type: string
  timestamp: number
  data: JsonObject
}
export interface Tables {
  agent_definitions: Revision<AgentDefinition>
  model_configs: Revision<ModelConfig>
  threads: Thread
  runs: Run
  entries: Entry
  events: Notice
}
export type Table = keyof Tables
type Listener = (notice: Notice) => unknown
type Filter = { threadId?: string; runId?: string; requestId?: string; status?: string }
export type RunListItem = Pick<Run, 'id' | 'threadId' | 'agentId' | 'status' | 'createdAt' | 'usage'>
export type HistoryRow = RunListItem &
  Pick<Run, 'requestId' | 'modelConfigId' | 'previousRunId' | 'input' | 'error' | 'data' | 'completedAt'>
export type ThreadRow = Pick<Thread, 'id' | 'headRunId' | 'createdAt'> & { title: string }
export type Meter = { usage: Run['usage']; usageStatus?: UsageStatus }
export type Boundary = { runId: string; seq: number; retainedInputEntryId?: string }
export interface Storage {
  // Newest first. Only follow committed predecessors of this exact head.
  branch(threadId: string, head: string, limit: number, stop?: string): string[]
  window(runId: string): ContextWindow | undefined
  boundary(entryId: string): Boundary | undefined
  messages(ids: string[], floor?: Boundary): MessageEntry[]
  runs(ids: string[]): Run[]
  historyRows(ids: string[]): HistoryRow[]
  threadPage(before: string | undefined, limit: number): ThreadRow[]
  entries(ids: string[]): Entry[]
  activity(ids: string[]): Notice[]
  meters(threadId: string): Iterable<Meter>
  usageFacts(runId: string): UsageFact[]
  settlementEvents(runId: string): Notice[]
  lastMessage(runId: string): MessageEntry | undefined
  runPage(threadId: string | null, before: string | undefined, limit: number): RunListItem[]
  read<K extends Table>(table: K, id: string): Tables[K] | undefined
  list<K extends Table>(table: K, filter?: Filter, after?: number, limit?: number): Tables[K][]
  write<K extends Table>(table: K, value: Tables[K]): void
  atomic<T>(fn: () => T): T
  lastEvent(runId?: string): Notice | undefined
  close(): void
}
export function listItem({ id, threadId, agentId, status, createdAt, usage }: Run): RunListItem {
  return { id, threadId, agentId, status, createdAt, usage }
}
export class Memory implements Storage {
  branch(threadId: string, head: string, limit: number, stop?: string) {
    const ids: string[] = []
    const seen = new Set<string>()
    let id: string | null = head
    while (id && ids.length < limit) {
      const r = this.rows.get('runs/' + id) as Run | undefined
      check(r?.threadId === threadId && r.status === 'completed' && !seen.has(id), 'invalid_branch')
      ids.push(id)
      if (id === stop) break
      seen.add(id)
      id = r.previousRunId
    }
    return ids
  }
  window(id: string) {
    return structuredClone((this.rows.get('runs/' + id) as Run | undefined)?.window)
  }
  boundary(id: string) {
    const e = this.rows.get('entries/' + id) as Entry | undefined
    if (e?.type === 'message' && e.message.role !== 'toolResult') return { runId: e.runId, seq: e.seq }
  }
  runs(ids: string[]) {
    return ids.map((id) => this.read('runs', id)!)
  }
  historyRows(ids: string[]) {
    return this.runs(ids)
  }
  threadPage(before: string | undefined, limit: number) {
    const rows = this.list('threads').reverse()
    const start = before ? rows.findIndex((t) => t.id === before) + 1 : 0
    return rows.slice(start, start + limit).map(({ id, headRunId, createdAt }) => ({
      id,
      headRunId,
      createdAt,
      title: this.list('runs', { threadId: id }, 0, 1)[0]?.input.trim().slice(0, 48) || '新对话',
    }))
  }
  private batch<K extends 'events' | 'entries'>(table: K, ids: string[]) {
    const wanted = new Set(ids),
      rows: Tables[K][] = []
    for (const [k, v] of this.rows)
      if (k.startsWith(table + '/') && 'runId' in v && v.runId && wanted.has(v.runId))
        rows.push(structuredClone(v) as Tables[K])
    return rows
  }
  entries(ids: string[]) {
    return this.batch('entries', ids)
  }
  messages(ids: string[], floor?: Boundary) {
    return this.entries(ids).filter(
      (e): e is MessageEntry =>
        e.type === 'message' &&
        (!floor || e.runId !== floor.runId || e.seq >= floor.seq || e.id === floor.retainedInputEntryId),
    )
  }
  activity(ids: string[]) {
    return this.batch('events', ids)
  }
  usageFacts(runId: string) {
    return this.list('entries', { runId })
  }
  settlementEvents(runId: string) {
    return this.list('events', { runId })
  }
  lastMessage(runId: string) {
    return this.list('entries', { runId })
      .reverse()
      .find((e) => e.type === 'message')
  }
  *meters(threadId: string) {
    const status = new Map<string, UsageStatus>()
    for (const v of this.rows.values())
      if ('offset' in v && v.threadId === threadId && v.runId && v.data.usageStatus)
        status.set(v.runId, v.data.usageStatus as UsageStatus)
    for (const v of this.rows.values())
      if ('status' in v && v.threadId === threadId && v.status !== 'running')
        yield { usage: structuredClone(v.usage), usageStatus: status.get(v.id) }
  }
  runPage(threadId: string | null, before: string | undefined, limit: number) {
    const rows = this.list('runs', threadId ? { threadId } : {}).reverse()
    const start = before ? rows.findIndex((r) => r.id === before) + 1 : 0
    return rows.slice(start, start + limit).map(listItem)
  }
  private rows = new Map<string, Tables[Table]>()
  private undo = new Map<string, Tables[Table] | undefined>()
  read<K extends Table>(t: K, id: string) {
    return structuredClone(this.rows.get(t + '/' + id)) as Tables[K] | undefined
  }
  list<K extends Table>(t: K, filter: Filter = {}, after = 0, limit = Infinity) {
    const result: Tables[K][] = []
    for (const [k, v] of this.rows) {
      if (!k.startsWith(t + '/') || ('offset' in v && v.offset <= after)) continue
      if (Object.entries(filter).every(([key, val]) => Reflect.get(v, key) === val))
        result.push(structuredClone(v) as Tables[K])
      if (result.length >= limit) break
    }
    return result
  }
  write<K extends Table>(table: K, v: Tables[K]) {
    const k = table + '/' + v.id
    if (!this.undo.has(k)) this.undo.set(k, this.rows.get(k))
    this.rows.set(k, structuredClone(v))
  }
  lastEvent(runId?: string) {
    return this.list('events', runId ? { runId } : {}).at(-1)
  }
  atomic<T>(fn: () => T) {
    try {
      return fn()
    } catch (e) {
      for (const [k, v] of this.undo) v ? this.rows.set(k, v) : this.rows.delete(k)
      throw e
    } finally {
      this.undo.clear()
    }
  }
  close() {}
}

export function byRun<T extends { runId: string | null }>(rows: T[]) {
  const groups = new Map<string, T[]>()
  for (const row of rows) {
    if (row.runId === null) continue
    const group = groups.get(row.runId)
    if (group) group.push(row)
    else groups.set(row.runId, [row])
  }
  return groups
}
export class Store {
  private listeners = new Set<Listener>()
  private pending?: Notice[]
  constructor(readonly db: Storage = new Memory()) {}
  subscribe(fn: Listener) {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }
  transaction<T>(fn: () => T): T {
    if (this.pending) return fn()
    const batch: Notice[] = []
    this.pending = batch
    let result: T
    try {
      result = this.db.atomic(fn)
    } finally {
      this.pending = undefined
    }
    // Delivery is always post-commit. Observers may synchronously request cancellation.
    for (const event of batch)
      for (const listener of this.listeners)
        queueMicrotask(() => {
          try {
            Promise.resolve(listener(structuredClone(event))).catch(() => {})
          } catch {}
        })
    return result
  }
  emit(run: Run | null, type: string, data: JsonObject = {}) {
    return this.transaction(() => {
      const offset = (this.db.lastEvent()?.offset ?? 0) + 1
      const event = {
        id: String(offset),
        offset,
        runSeq: run ? (this.db.lastEvent(run.id)?.runSeq ?? 0) + 1 : 0,
        runId: run?.id ?? null,
        threadId: run?.threadId ?? null,
        type,
        timestamp: Date.now(),
        data,
      }
      this.db.write('events', event)
      this.pending!.push(event)
      return event
    })
  }
  require<K extends Table>(table: K, id: string) {
    const row = this.db.read(table, id)
    check(row, table + '.not_found', 404)
    return row
  }
  save<K extends 'agent_definitions' | 'model_configs'>(
    table: K,
    value: Tables[K]['value'],
    expected = 0,
    archived = false,
  ) {
    if (table === 'agent_definitions') validateAgent(value as AgentDefinition)
    else validateModel(value as ModelConfig)
    return this.transaction(() => {
      const current = this.db.read(table, value.id)
      check((current?.revision ?? 0) === expected, 'revision_conflict', 409)
      const row = { id: value.id, value, revision: expected + 1, archived } as Tables[K]
      this.db.write(table, row)
      this.emit(null, 'catalog.changed', { catalog: table, id: row.id, revision: row.revision, archived })
      return row
    })
  }
  createThread(
    init: Pick<Thread, 'initialMessages' | 'initialData'> = { initialMessages: [], initialData: {} },
  ) {
    const row = { ...init, id: randomUUID(), headRunId: null, createdAt: Date.now() }
    this.transaction(() => this.db.write('threads', row))
    return row
  }
  active(threadId: string) {
    return this.db.list('runs', { threadId, status: 'running' })[0]
  }
  move(threadId: string, expected: string | null, head: string | null) {
    return this.transaction(() => {
      const thread = this.require('threads', threadId)
      check(expected === thread.headRunId && !this.active(threadId), 'head_conflict', 409)
      if (head !== null) {
        const target = this.require('runs', head)
        check(target.threadId === threadId && target.status === 'completed', 'invalid_branch')
      }
      thread.headRunId = head
      this.db.write('threads', thread)
      const changed = head ?? expected
      if (changed) this.emit(this.require('runs', changed), 'thread.head.changed', { headRunId: head })
      return thread
    })
  }
  branch(threadId: string, head: string | null, limit = Infinity, stop?: string) {
    if (!head || limit <= 0) return []
    const ids = this.db.branch(threadId, head, limit, stop)
    check(ids[0] === head, 'invalid_branch')
    return ids
  }
  batch<R extends HistoryRow>(runs: R[]) {
    const ids = runs.map((r) => r.id)
    const entries = byRun(this.db.entries(ids))
    const events = byRun(this.db.activity(ids))
    return runs.map((run) => {
      const activity = events.get(run.id) ?? []
      const end = activity.find((e) => e.type === 'run.' + run.status)
      return {
        run,
        entries: entries.get(run.id) ?? [],
        activity,
        usageStatus: end?.data.usageStatus as UsageStatus | undefined,
      }
    })
  }
  terminal(run: Run) {
    const latest = this.db.lastEvent(run.id)
    return latest?.type === 'run.' + run.status
      ? latest
      : this.db.activity([run.id]).find((e) => e.type === 'run.' + run.status)
  }
  record(id: string): RunRecord {
    const run = this.require('runs', id)
    const entries = this.db.list('entries', { runId: id })
    if (run.status === 'running') return { run, entries }
    const end = this.terminal(run)
    return { run, entries, usageStatus: end?.data.usageStatus as UsageStatus }
  }
  history(threadId: string, head = this.require('threads', threadId).headRunId, limit = Infinity) {
    const ids = this.branch(threadId, head, limit)
    return this.batch(this.db.runs(ids.reverse())).map(({ activity, ...record }) => record)
  }
  updateData(runId: string, namespace: string, value: JsonObject) {
    key(namespace)
    this.transaction(() => {
      const r = this.require('runs', runId)
      r.data[namespace] = value
      this.db.write('runs', r)
      this.emit(r, 'data.changed', { namespace })
    })
  }
}
