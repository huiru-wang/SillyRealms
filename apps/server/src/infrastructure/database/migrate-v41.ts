import type { DatabaseSync } from 'node:sqlite';
import { PLUGIN_RUN_DATA_SQL } from './schema.js';

export const V41_PLUGIN_RUN_DATA_SQL = `CREATE TABLE plugin_run_data (
  session_id TEXT NOT NULL,
  run_id TEXT NOT NULL,
  plugin_id TEXT NOT NULL,
  data_version INTEGER NOT NULL CHECK (data_version > 0),
  data_json TEXT NOT NULL CHECK (json_valid(data_json)),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (run_id, plugin_id),
  FOREIGN KEY (session_id, run_id) REFERENCES runs(session_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_plugin_run_data_session_plugin ON plugin_run_data(session_id, plugin_id);`;

export function migrateV41(db: DatabaseSync) {
  db.exec('ALTER TABLE plugin_run_data RENAME TO legacy_plugin_run_data');
  db.exec(PLUGIN_RUN_DATA_SQL);
  db.exec(`INSERT INTO plugin_run_data(session_id, run_id, plugin_id, data_json, created_at)
    SELECT session_id, run_id, plugin_id, data_json, created_at FROM legacy_plugin_run_data ORDER BY rowid;
    DROP TABLE legacy_plugin_run_data;`);
  if (db.prepare('PRAGMA foreign_key_check(plugin_run_data)').get()) throw Error('SERVER_DATABASE_FOREIGN_KEY_MISMATCH');
}
