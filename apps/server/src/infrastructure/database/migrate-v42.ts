import type { DatabaseSync } from 'node:sqlite';
import { MODEL_PROXY_COLUMN, PROJECT_PROXY_COLUMN, SCHEMA_SQL } from './schema.js';

export const V42_SCHEMA_SQL = SCHEMA_SQL.replace(', ' + MODEL_PROXY_COLUMN, '').replace(', ' + PROJECT_PROXY_COLUMN, '');

export function migrateV42(db: DatabaseSync) {
  db.exec('ALTER TABLE api_model_configs ADD COLUMN ' + MODEL_PROXY_COLUMN);
  db.exec('ALTER TABLE app_settings ADD COLUMN ' + PROJECT_PROXY_COLUMN);
}
