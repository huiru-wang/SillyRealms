export const ADD_PLUGIN_DATA_SQL = `
CREATE TABLE plugin_data (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plugin_id TEXT NOT NULL,
  scope TEXT NOT NULL CHECK(length(scope) > 0),
  scope_id TEXT NOT NULL,
  key TEXT NOT NULL CHECK(length(key) > 0),
  value_json TEXT NOT NULL CHECK(json_valid(value_json)),
  sort INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version > 0),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX idx_plugin_data_key ON plugin_data(plugin_id, scope, scope_id, key);
CREATE INDEX idx_plugin_data_list ON plugin_data(plugin_id, scope, scope_id, sort, id);
`;
