import { describe, expect, it } from 'vitest';
import { openDatabase } from '../../infrastructure/database/connection.js';
import { decodeUsage, emptyUsage } from '../agent/index.js';

describe('v50 run storage', () => {
  it('uses only validated aggregate counters', () => {
    expect(decodeUsage(JSON.stringify(emptyUsage()))).toEqual(emptyUsage());
    expect(() => decodeUsage(JSON.stringify({ ...emptyUsage(), totalTokens: -1 }))).toThrow();
    expect(() => decodeUsage(JSON.stringify({ requests: [] }))).toThrow();
  });

  it('uses bounded run and message indexes and enforces session and run ownership', () => {
    const db = openDatabase(':memory:');
    try {
      expect(db.prepare('PRAGMA foreign_key_list(runs)').all()).toMatchObject([
        { table: 'threads', from: 'session_id', on_delete: 'CASCADE' },
        { table: 'threads', from: 'thread_id', on_delete: 'CASCADE' },
      ]);
      expect(db.prepare('PRAGMA foreign_key_list(entries)').all()).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ table: 'runs', from: 'run_id', to: 'id' }),
          expect.objectContaining({ table: 'runs', from: 'session_id', to: 'session_id' }),
        ]),
      );
      expect(
        db
          .prepare('PRAGMA table_info(entries)')
          .all()
          .map((row) => row.name),
      ).not.toContain('metrics_json');
      const plans = [
        [
          "SELECT * FROM runs WHERE session_id='s' AND thread_id='main' AND seq<123 ORDER BY seq DESC LIMIT 6",
          'idx_runs_thread_page',
        ],
        [
          "SELECT * FROM entries WHERE session_id='s' AND thread_id='main' AND type='message' AND run_id IN ('r1','r2') ORDER BY run_id,seq",
          'idx_entries_run',
        ],
      ] as const;
      for (const [sql, index] of plans) {
        const details = db
          .prepare('EXPLAIN QUERY PLAN ' + sql)
          .all()
          .map((row) => row.detail)
          .join('\n');
        expect(details).toContain(index);
      }
    } finally {
      db.close();
    }
  });
});
