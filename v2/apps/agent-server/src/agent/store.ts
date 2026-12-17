import { randomUUID } from 'node:crypto'
import type { JsonObject } from '@earendil-works/pi-ai'
import type { AgentDefinition, ModelConfig, Run, Entry, Thread, RunRecord, UsageStatus } from './types.js'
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
export interface Storage {
  read<K extends Table>(table: K, id: string): Tables[K] | undefined
  list<K extends Table>(table: K, filter?: Filter, after?: number, limit?: number): Tables[K][]
  write<K extends Table>(table: K, value: Tables[K]): void
  atomic<T>(fn: () => T): T
  lastEvent(runId?: string): Notice | undefined
  close(): void
}
export class Memory implements Storage {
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
  *ancestors(threadId: string, head: string | null) {
    const seen = new Set<string>()
    while (head) {
      const run: Run = this.require('runs', head)
      check(!seen.has(head) && run.status === 'completed' && run.threadId === threadId, 'invalid_branch')
      seen.add(head)
      yield run
      head = run.previousRunId
    }
  }
  terminal(run: Run) {
    const latest = this.db.lastEvent(run.id)
    return latest?.type === 'run.' + run.status
      ? latest
      : this.db.list('events', { runId: run.id }).find((e) => e.type === 'run.' + run.status)
  }
  record(id: string): RunRecord {
    const run = this.require('runs', id)
    const entries = this.db.list('entries', { runId: id })
    if (run.status === 'running') return { run, entries }
    const end = this.terminal(run)
    return { run, entries, usageStatus: end?.data.usageStatus as UsageStatus }
  }
  history(threadId: string, head = this.require('threads', threadId).headRunId, limit = Infinity) {
    const rows: RunRecord[] = []
    if (!limit) return rows
    for (const r of this.ancestors(threadId, head)) {
      rows.push(this.record(r.id))
      if (rows.length >= limit) break
    }
    return rows.reverse()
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
