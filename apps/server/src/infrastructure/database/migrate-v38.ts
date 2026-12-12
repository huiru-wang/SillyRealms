import type { DatabaseSync } from 'node:sqlite';

// Frozen table and indexes, also used by the v36-to-v37 migration.
export const V38_RUNS_SQL = `CREATE TABLE runs (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('running','stopping','completed','stopped')),
  stop_reason TEXT,
  state TEXT CHECK(state IS NULL OR (json_valid(state) AND json_type(state) = 'array')),
  context_config_json TEXT CHECK(context_config_json IS NULL OR (json_valid(context_config_json) AND json_type(context_config_json) = 'object')),
  context_checkpoint_json TEXT CHECK(context_checkpoint_json IS NULL OR (json_valid(context_checkpoint_json) AND json_type(context_checkpoint_json) = 'object')),
  metrics_json TEXT NOT NULL DEFAULT '{"main":null,"summaries":{}}'
    CHECK (json_valid(metrics_json) AND json_type(metrics_json) = 'object'),
  created_at INTEGER NOT NULL,
  finished_at INTEGER,
  CHECK ((status IN ('running','stopping') AND finished_at IS NULL AND stop_reason IS NULL)
      OR (status = 'completed' AND finished_at IS NOT NULL AND stop_reason IS NULL)
      OR (status = 'stopped' AND finished_at IS NOT NULL AND stop_reason IS NOT NULL))
);
CREATE INDEX idx_runs_session_page ON runs(session_id, seq DESC);
CREATE UNIQUE INDEX idx_runs_session_active ON runs(session_id)
  WHERE status IN ('running','stopping');
CREATE UNIQUE INDEX idx_runs_session_id ON runs(session_id, id);`;

export function migrateV38(db: DatabaseSync) {
  db.exec(`UPDATE runs SET metrics_json=json_set(metrics_json, '$.main.legacyMaxInputTokens',
      json_extract(context_config_json,'$.contextStrategy.maxContextTokens'))
    WHERE json_array_length(metrics_json,'$.main.requests') > 0
      AND json_type(context_config_json,'$.contextStrategy.maxContextTokens')='integer'
      AND json_extract(context_config_json,'$.contextStrategy.maxContextTokens') > 0;
    ALTER TABLE runs DROP COLUMN context_config_json;`);
}
