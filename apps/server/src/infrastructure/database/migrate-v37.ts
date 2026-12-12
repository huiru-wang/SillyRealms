import type { DatabaseSync } from 'node:sqlite';
import { ENTRIES_SQL, ENTRY_INDEXES_SQL } from './schema.js';

// Frozen definition used to recognize v37 before changing any data.
export const V37_ENTRIES_SQL = `CREATE TABLE entries (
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
    FOREIGN KEY(session_id,run_id) REFERENCES runs(session_id,id) ON DELETE CASCADE,
    UNIQUE(session_id, seq),
    CHECK (
      (type = 'material' AND role IS NOT NULL AND role IN ('lorebook','character') AND material_id IS NOT NULL AND length(trim(material_id)) > 0 AND status IS NULL) OR
      (type = 'compaction' AND role IS NULL AND material_id IS NULL AND status IS NULL) OR
      (type = 'message' AND material_id IS NULL AND role IS NOT NULL AND status IS NOT NULL AND (
        (role = 'user' AND status = 'complete') OR
        (role = 'assistant' AND status IN ('streaming','complete','partial'))
      ))
    )
)`;

export function migrateV37(db: DatabaseSync) {
  db.exec('ALTER TABLE entries RENAME TO entries_v37');
  db.exec(ENTRIES_SQL);
  const columns = 'id,session_id,parent_id,run_id,seq,type,role,material_id,timestamp,payload,ext_data,status,created_at,updated_at';
  db.exec('INSERT INTO entries (' + columns + ') SELECT ' + columns + ' FROM entries_v37');
  db.exec('DROP TABLE entries_v37');
  db.exec(ENTRY_INDEXES_SQL);
  if (db.prepare('PRAGMA foreign_key_check').get()) throw Error('SERVER_DATABASE_FOREIGN_KEY_MISMATCH');
}
