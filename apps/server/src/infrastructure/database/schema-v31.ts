/** Recreated once on upgrade. Configuration and installed packages live in separate tables. */
export const PLUGIN_RUNTIME_TABLES = `
CREATE UNIQUE INDEX idx_runs_session_id ON runs(session_id, id);
CREATE TABLE plugin_run_data (
  session_id TEXT NOT NULL,
  run_id TEXT NOT NULL,
  plugin_id TEXT NOT NULL,
  data_version INTEGER NOT NULL CHECK (data_version > 0),
  data_json TEXT NOT NULL CHECK (json_valid(data_json)),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (run_id, plugin_id),
  FOREIGN KEY (session_id, run_id) REFERENCES runs(session_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_plugin_run_data_session_plugin ON plugin_run_data(session_id, plugin_id);
CREATE TABLE plugin_hook_audit (
  invocation_id TEXT PRIMARY KEY NOT NULL,
  execution_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  plugin_id TEXT NOT NULL,
  hook TEXT NOT NULL CHECK (hook IN ('context:afterRender', 'output.afterGenerate')),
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
