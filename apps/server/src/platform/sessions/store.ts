export const schema = `CREATE TABLE sessions (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)>0 AND id=trim(id)),
  runtime_config TEXT NOT NULL CHECK (
    json_valid(runtime_config) AND json_type(runtime_config)='object'
    AND json_type(runtime_config,'$.stage') IS NULL
    AND json_type(runtime_config,'$.ui') IS 'object'
    AND json_type(runtime_config,'$.ui.components') IS 'array'
    AND json_type(runtime_config,'$.ui.messageRules') IS 'array'
    AND json_type(runtime_config,'$.provider') IS 'object'
    AND json_type(runtime_config,'$.agentId') IS 'text'
    AND length(trim(json_extract(runtime_config,'$.agentId')))>0
    AND (json_type(runtime_config,'$.apiModelConfigId') IS 'null'
      OR json_type(runtime_config,'$.apiModelConfigId') IS 'text')
  ),
  model_ref TEXT GENERATED ALWAYS AS (
    json_extract(runtime_config,'$.apiModelConfigId')
  ) VIRTUAL REFERENCES api_model_configs(id) ON DELETE RESTRICT,
  title TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;
CREATE INDEX idx_sessions_updated ON sessions(updated_at DESC,id DESC);
CREATE INDEX idx_sessions_agent ON sessions(json_extract(runtime_config,'$.agentId'));
CREATE INDEX idx_sessions_model ON sessions(model_ref);
`;
