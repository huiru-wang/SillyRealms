import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import type { Storage, Tables, Table, Notice } from '../agent/store.js'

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
