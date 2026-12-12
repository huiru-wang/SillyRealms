import type { DatabaseSync } from 'node:sqlite';
import { V38_RUNS_SQL } from './migrate-v38.js';

// Only these three sqlite_schema objects differ between the released v36 and v37 databases.
export const V36_RUNS_SQL = `CREATE TABLE runs (
  page_key INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  session_id TEXT NOT NULL,
  assistant_entry_id TEXT NOT NULL UNIQUE,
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
)`;

export const V36_ENTRIES_SQL = `CREATE TABLE entries (
    id           TEXT PRIMARY KEY NOT NULL,
    session_id   TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    parent_id    TEXT,
    run_id       TEXT NOT NULL,
    seq          INTEGER NOT NULL,
    type         TEXT NOT NULL CHECK(type IN ('message', 'compaction', 'material')),
    role         TEXT,
    material_id  TEXT,
    timestamp    INTEGER NOT NULL,
    payload      TEXT NOT NULL CHECK(json_valid(payload) AND json_type(payload) = 'object'),
    ext_data     TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(ext_data) AND json_type(ext_data) = 'object'),
    status       TEXT,
    created_at   INTEGER NOT NULL,
    updated_at   INTEGER NOT NULL,
    UNIQUE(session_id, seq),
    CHECK (
      (type = 'material' AND role IS NOT NULL AND role IN ('lorebook','character') AND material_id IS NOT NULL AND length(trim(material_id)) > 0 AND status IS NULL) OR
      (type = 'compaction' AND role IS NULL AND material_id IS NULL AND status IS NULL) OR
      (type = 'message' AND material_id IS NULL AND role IS NOT NULL AND status IS NOT NULL AND (
        (role = 'user' AND status = 'complete') OR
        (role = 'assistant' AND status IN ('complete','partial'))
      ))
    )
)`;

export const V36_PAGE_INDEX_SQL = 'CREATE INDEX idx_runs_session_page ON runs(session_id, page_key DESC)';

/** Rebuild the parent table inside the openDatabase transaction. Its plugin children stay in place. */
export function migrateV36Runs(db: DatabaseSync) {
  const readSequence = db.prepare("SELECT seq FROM sqlite_sequence WHERE name='runs'");
  readSequence.setReadBigInts(true);
  const previousSequence = readSequence.get()?.seq;

  // The visible assistant entry already has its own ID. A reserved ID for an
  // interrupted turn with no output must never become a synthetic message.
  db.exec(`CREATE TEMP TABLE saved_runs AS
    SELECT page_key AS seq, id, session_id, status, stop_reason, state, context_config_json,
           context_checkpoint_json, metrics_json, created_at, finished_at FROM runs;
    DROP TABLE runs;`);
  db.exec(V38_RUNS_SQL);
  db.exec(`INSERT INTO runs(seq,id,session_id,status,stop_reason,state,context_config_json,
                          context_checkpoint_json,metrics_json,created_at,finished_at)
    SELECT seq,id,session_id,status,stop_reason,state,context_config_json,
           context_checkpoint_json,metrics_json,created_at,finished_at FROM saved_runs;
    DROP TABLE temp.saved_runs;`);

  // A deleted Run may have held the largest key ever issued to a pagination client.
  if (previousSequence !== undefined) {
    db.prepare("UPDATE sqlite_sequence SET seq=? WHERE name='runs'").run(previousSequence);
  }
}
