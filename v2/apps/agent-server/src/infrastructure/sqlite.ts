import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import type {
  Storage,
  Tables,
  Table,
  Notice,
  Boundary,
  Meter,
  RunListItem,
  HistoryRow,
} from '../agent/store.js'

import { check } from '../agent/validate.js'
import type { UsageFact } from '../agent/usage.js'
import type { ContextWindow, MessageEntry } from '../agent/types.js'

// Derived indexes only. Existing version-1 files retain all their rows and layout.
const activityTypes =
  "('tool.started','tool.ended','thinking.delta','run.completed','run.failed','run.cancelled')"
const indexes = `
 CREATE INDEX IF NOT EXISTS branch_links ON runs(id,threadId,status,body->>'previousRunId');
 CREATE INDEX IF NOT EXISTS settled_usage ON runs(threadId,id,usage) WHERE status!='running';
 CREATE INDEX IF NOT EXISTS terminal_usage ON events(runId,json_extract(body,'$.data.usageStatus'))
   WHERE json_extract(body,'$.data.usageStatus') IS NOT NULL;
 CREATE INDEX IF NOT EXISTS run_activity ON events(runId,runSeq) WHERE body->>'type' IN ${activityTypes};`

const schema = `
 CREATE TABLE agent_definitions (id TEXT PRIMARY KEY, body TEXT NOT NULL);
 CREATE TABLE model_configs (id TEXT PRIMARY KEY, body TEXT NOT NULL);
 CREATE TABLE threads (id TEXT PRIMARY KEY, body TEXT NOT NULL);
 CREATE TABLE runs (id TEXT PRIMARY KEY, body TEXT NOT NULL, data TEXT NOT NULL, usage TEXT,
   requestId TEXT AS (body->>'requestId') UNIQUE,
   threadId TEXT AS (body->>'threadId'), status TEXT AS (body->>'status'));
 CREATE UNIQUE INDEX active ON runs(threadId) WHERE status='running';
 CREATE INDEX by_thread ON runs(threadId);
 CREATE TABLE entries (id TEXT PRIMARY KEY, body TEXT NOT NULL,
   runId TEXT AS (body->>'runId') REFERENCES runs(id), seq INTEGER AS (body->>'seq'),
   type TEXT AS (body->>'type'), UNIQUE(runId,seq));
 CREATE TABLE events (id TEXT PRIMARY KEY, body TEXT NOT NULL,
   runId TEXT AS (body->>'runId') REFERENCES runs(id), threadId TEXT AS (body->>'threadId'),
   offset INTEGER AS (body->>'offset') UNIQUE, runSeq INTEGER AS (body->>'runSeq'),
   UNIQUE(runId,runSeq));
 CREATE INDEX thread_events ON events(threadId,offset);
 PRAGMA user_version=1;`

export class SQLite implements Storage {
  private db: DatabaseSync
  constructor(file: string) {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
    this.db = new DatabaseSync(file)
    try {
      this.db.exec('PRAGMA locking_mode=EXCLUSIVE; PRAGMA foreign_keys=ON; BEGIN EXCLUSIVE')
      const version = this.db.prepare('PRAGMA user_version').get()!.user_version
      if (version === 0) {
        if (this.db.prepare("SELECT name FROM sqlite_master WHERE type='table' LIMIT 1").get())
          throw new Error('unknown_schema_version')
        this.db.exec(schema)
      } else if (
        version !== 1 ||
        !this.db.prepare("SELECT name FROM sqlite_master WHERE name='agent_definitions'").get()
      )
        throw new Error('unknown_schema_version')
      this.db.exec(indexes)
      this.db.exec('COMMIT')
    } catch (e) {
      this.close()
      throw e
    }
  }
  close() {
    this.db.close()
  }
  atomic<T>(fn: () => T) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = fn()
      this.db.exec('COMMIT')
      return result
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }
  private decode<K extends Table>(t: K, row: Record<string, unknown>): Tables[K] {
    const v = JSON.parse(String(row.body))
    if (t === 'runs') {
      v.data = JSON.parse(String(row.data))
      v.usage = row.usage ? JSON.parse(String(row.usage)) : null
    }
    return v
  }
  read<K extends Table>(t: K, id: string) {
    const row = this.db.prepare(`SELECT * FROM ${t} WHERE id=?`).get(id)
    if (row) return this.decode(t, row)
  }
  list<K extends Table>(t: K, filter: Parameters<Storage['list']>[1] = {}, after = 0, limit = -1) {
    const clauses = Object.keys(filter).map((k) => {
      if (!['threadId', 'runId', 'requestId', 'status'].includes(k)) throw new Error('bad_filter')
      return k + '=?'
    })
    const args: (string | number)[] = Object.values(filter)
    if (t === 'events') {
      clauses.push('offset>?')
      args.push(after)
    }
    const where = clauses.length ? ' WHERE ' + clauses.join(' AND ') : ''
    const order = t === 'events' ? 'offset' : t === 'entries' ? 'seq' : 'rowid'
    return this.db
      .prepare(`SELECT * FROM ${t}${where} ORDER BY ${order} LIMIT ?`)
      .all(...args, limit)
      .map((row) => this.decode(t, row))
  }
  branch(threadId: string, head: string, limit: number, stop?: string) {
    // Predecessors must have been admitted earlier. Stop in SQL even for
    // corrupt cycles and reject a missing, non-committed or cross-thread link.
    const rows = this.db
      .prepare(
        `WITH RECURSIVE chain(id,prev,depth,ord) AS (
      SELECT id,body->>'previousRunId',1,rowid FROM runs INDEXED BY branch_links
        WHERE id=? AND threadId=? AND status='completed'
      UNION ALL
      SELECT r.id,r.body->>'previousRunId',c.depth+1,r.rowid FROM chain c
        JOIN runs r INDEXED BY branch_links ON r.id=c.prev AND r.rowid<c.ord
        WHERE r.threadId=? AND r.status='completed' AND c.id IS NOT ? AND c.depth < ?
    ) SELECT id,prev FROM chain ORDER BY depth`,
      )
      .all(head, threadId, threadId, stop ?? null, Number.isFinite(limit) ? limit : Number.MAX_SAFE_INTEGER)
    const tail = rows.at(-1)
    check(tail && (!tail.prev || tail.id === stop || rows.length === limit), 'invalid_branch')
    return rows.map((row) => String(row.id))
  }
  window(id: string): ContextWindow | undefined {
    const row = this.db
      .prepare("SELECT body->'window' AS boundary FROM runs WHERE id=? AND status='completed'")
      .get(id)
    if (row?.boundary) return JSON.parse(String(row.boundary))
  }
  boundary(id: string) {
    const row = this.db
      .prepare(
        `SELECT runId,seq FROM entries WHERE id=? AND type='message'
      AND json_extract(body,'$.message.role')!='toolResult'`,
      )
      .get(id)
    if (row) return { runId: String(row.runId), seq: Number(row.seq) }
  }
  runs(ids: string[]) {
    if (!ids.length) return []
    return this.db
      .prepare(
        `SELECT r.body,r.data,r.usage FROM json_each(?) j CROSS JOIN runs r
      ON r.id=j.value ORDER BY j.key`,
      )
      .all(JSON.stringify(ids))
      .map((r) => this.decode('runs', r))
  }
  historyRows(ids: string[]) {
    if (!ids.length) return []
    return this.db
      .prepare(
        `SELECT r.id,r.threadId,r.status,r.usage,r.data,
      r.body->>'agentId' AS agentId,r.body->>'requestId' AS requestId,
      r.body->>'modelConfigId' AS modelConfigId,r.body->>'previousRunId' AS previousRunId,
      r.body->>'input' AS input,r.body->>'error' AS error,r.body->>'createdAt' AS createdAt,
      r.body->>'completedAt' AS completedAt FROM json_each(?) j CROSS JOIN runs r
      ON r.id=j.value ORDER BY j.key`,
      )
      .all(JSON.stringify(ids))
      .map(
        (row) =>
          ({
            ...row,
            data: JSON.parse(String(row.data)),
            usage: row.usage ? JSON.parse(String(row.usage)) : null,
          }) as HistoryRow,
      )
  }
  threadPage(before: string | undefined, limit: number) {
    return this.db
      .prepare(
        `SELECT t.id,t.body->>'headRunId' AS headRunId,t.body->>'createdAt' AS createdAt,
      (SELECT substr(trim(r.body->>'input'),1,48) FROM runs r WHERE r.threadId=t.id ORDER BY rowid LIMIT 1) AS title
      FROM threads t ` +
          (before ? 'WHERE t.rowid<(SELECT rowid FROM threads WHERE id=?) ' : '') +
          'ORDER BY t.rowid DESC LIMIT ?',
      )
      .all(...(before ? [before] : []), limit)
      .map((row) => ({
        id: String(row.id),
        headRunId: row.headRunId as string | null,
        createdAt: Number(row.createdAt),
        title: String(row.title || '新对话'),
      }))
  }
  entries(ids: string[]) {
    if (!ids.length) return []
    return this.db
      .prepare(
        `SELECT e.body FROM json_each(?) j CROSS JOIN entries e
      ON e.runId=j.value ORDER BY j.key,e.seq`,
      )
      .all(JSON.stringify(ids))
      .map((e) => this.decode('entries', e))
  }
  messages(ids: string[], floor?: Boundary): MessageEntry[] {
    if (!ids.length) return []
    const rows = this.db
      .prepare(
        `SELECT e.body FROM json_each(?) j CROSS JOIN entries e
      ON e.runId=j.value AND e.seq >= CASE WHEN j.value=? THEN ? ELSE 0 END
      WHERE e.type='message' ORDER BY j.key,e.seq`,
      )
      .all(JSON.stringify(ids), floor?.runId ?? null, floor?.seq ?? 0)
    if (floor?.retainedInputEntryId && ids.includes(floor.runId)) {
      const row = this.db
        .prepare(
          `SELECT body FROM entries WHERE id=? AND runId=? AND seq<?
        AND json_extract(body,'$.message.role')='user'`,
        )
        .get(floor.retainedInputEntryId, floor.runId, floor.seq)
      check(row, 'invalid_window')
      rows.unshift(row)
    }
    return rows.map((e) => this.decode('entries', e) as MessageEntry)
  }
  activity(ids: string[]) {
    if (!ids.length) return []
    return this.db
      .prepare(
        `SELECT e.body FROM json_each(?) j CROSS JOIN events e INDEXED BY run_activity
      ON e.runId=j.value WHERE e.body->>'type' IN ${activityTypes} ORDER BY j.key,e.runSeq`,
      )
      .all(JSON.stringify(ids))
      .map((e) => this.decode('events', e))
  }
  usageFacts(runId: string): UsageFact[] {
    return this.db
      .prepare(
        `SELECT id,type,json_extract(body,'$.message.role') AS role,
      json_extract(body,'$.message.stopReason') AS reason,
      coalesce(json_extract(body,'$.message.usage'),json_extract(body,'$.usage')) AS usage
      FROM entries WHERE runId=? ORDER BY seq`,
      )
      .all(runId)
      .map((row) => {
        const id = String(row.id),
          usage = row.usage ? JSON.parse(String(row.usage)) : undefined
        return row.type === 'message'
          ? {
              id,
              type: 'message',
              message: { role: String(row.role), stopReason: String(row.reason), usage },
            }
          : { id, type: 'compaction', usage }
      })
  }
  settlementEvents(runId: string) {
    return this.db
      .prepare(
        `SELECT body FROM events WHERE runId=? AND body->>'type' IN
      ('model.started','summary.started','summary.ended','tool.started','tool.ended','tool.unknown','run.cancelling')
      ORDER BY runSeq`,
      )
      .all(runId)
      .map((row) => this.decode('events', row))
  }
  lastMessage(runId: string) {
    const row = this.db
      .prepare("SELECT body FROM entries WHERE runId=? AND type='message' ORDER BY seq DESC LIMIT 1")
      .get(runId)
    if (row) return this.decode('entries', row) as MessageEntry
  }
  *meters(threadId: string): Iterable<Meter> {
    const rows = this.db
      .prepare(
        `SELECT r.usage,(SELECT json_extract(e.body,'$.data.usageStatus')
      FROM events e INDEXED BY terminal_usage WHERE e.runId=r.id
      AND json_extract(e.body,'$.data.usageStatus') IS NOT NULL LIMIT 1) AS usageStatus
      FROM runs r INDEXED BY settled_usage WHERE r.threadId=? AND r.status!='running'`,
      )
      .iterate(threadId)
    for (const row of rows)
      yield {
        usage: row.usage ? JSON.parse(String(row.usage)) : null,
        usageStatus: row.usageStatus as Meter['usageStatus'],
      }
  }
  runPage(threadId: string | null, before: string | undefined, limit: number): RunListItem[] {
    const where: string[] = [],
      args: string[] = []
    if (threadId) {
      where.push('threadId=?')
      args.push(threadId)
    }
    if (before) {
      where.push('rowid < (SELECT rowid FROM runs WHERE id=?)')
      args.push(before)
    }
    return this.db
      .prepare(
        `SELECT id,threadId,status,body->>'agentId' AS agentId,
      body->>'createdAt' AS createdAt,usage FROM runs ` +
          (where.length ? 'WHERE ' + where.join(' AND ') : '') +
          ' ORDER BY rowid DESC LIMIT ?',
      )
      .all(...args, limit)
      .map((r) => ({
        id: String(r.id),
        threadId: r.threadId as string | null,
        status: r.status as RunListItem['status'],
        agentId: r.agentId as string | null,
        createdAt: Number(r.createdAt),
        usage: r.usage ? JSON.parse(String(r.usage)) : null,
      }))
  }
  lastEvent(runId?: string): Notice | undefined {
    const row = this.db
      .prepare(
        'SELECT body FROM events ' +
          (runId ? 'WHERE runId=? ORDER BY runSeq ' : 'ORDER BY offset ') +
          'DESC LIMIT 1',
      )
      .get(...(runId ? [runId] : []))
    return row && JSON.parse(String(row.body))
  }
  write<K extends Table>(t: K, v: Tables[K]) {
    if ('status' in v) {
      const { usage, data, ...body } = v
      this.db
        .prepare(
          `INSERT INTO runs(id,body,data,usage) VALUES(?,?,?,?)
       ON CONFLICT(id) DO UPDATE SET body=excluded.body, data=excluded.data, usage=excluded.usage`,
        )
        .run(v.id, JSON.stringify(body), JSON.stringify(data), usage ? JSON.stringify(usage) : null)
    } else {
      const conflict =
        t === 'entries' || t === 'events' ? '' : ' ON CONFLICT(id) DO UPDATE SET body=excluded.body'
      this.db.prepare(`INSERT INTO ${t}(id,body) VALUES(?,?)` + conflict).run(v.id, JSON.stringify(v))
    }
  }
}
