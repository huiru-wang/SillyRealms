import { SCHEMA_SQL as previous } from './schema-v26.js';

export const PLUGIN_CONFIG_TABLES = `
CREATE TABLE plugins (
  id TEXT PRIMARY KEY NOT NULL,
  version TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
  settings_json TEXT NOT NULL DEFAULT '{}'
    CHECK (json_valid(settings_json) AND json_type(settings_json) = 'object')
);

CREATE TABLE plugin_kv (
  plugin_id TEXT NOT NULL,
  key TEXT NOT NULL,
  value_json TEXT NOT NULL CHECK (json_valid(value_json)),
  revision INTEGER NOT NULL CHECK (revision > 0),
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (plugin_id, key)
);

`;
export const PLUGIN_TABLES = PLUGIN_CONFIG_TABLES + `
CREATE TABLE plugin_run_data (
  run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  plugin_id TEXT NOT NULL,
  data_version INTEGER NOT NULL CHECK (data_version > 0),
  data_json TEXT NOT NULL CHECK (json_valid(data_json)),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (run_id, plugin_id)
);

CREATE TABLE plugin_hook_audit (
  invocation_id TEXT PRIMARY KEY NOT NULL,
  execution_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  plugin_id TEXT NOT NULL,
  hook TEXT NOT NULL CHECK (hook IN ('context:afterRender', 'run:afterGenerate')),
  hook_result TEXT NOT NULL CHECK (hook_result IN ('accepted','failed','timedOut','cancelled')),
  metrics_json TEXT CHECK (
    metrics_json IS NULL OR (json_valid(metrics_json) AND json_type(metrics_json) = 'object')
  ),
  summary_json TEXT CHECK (summary_json IS NULL OR json_valid(summary_json)),
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_plugin_hook_audit_plugin ON plugin_hook_audit(plugin_id);
CREATE INDEX idx_plugin_hook_audit_run ON plugin_hook_audit(run_id);
`;
const legacyWorldColumn = "ALTER TABLE worlds ADD COLUMN required_plugins_json TEXT CHECK(required_plugins_json IS NULL OR (json_valid(required_plugins_json) AND json_type(required_plugins_json)='array'));";
export const SCHEMA_SQL = previous + legacyWorldColumn + PLUGIN_TABLES;
