export const schema = `CREATE TABLE app_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  default_agent_id TEXT NOT NULL CHECK(length(trim(default_agent_id))>0),
  default_api_model_config_id TEXT REFERENCES api_model_configs(id) ON DELETE RESTRICT,
  proxy_url TEXT,
  locale TEXT NOT NULL DEFAULT 'zh-CN' CHECK (locale IN ('zh-CN','en','ja')),
  cover_mosaic_density INTEGER NOT NULL DEFAULT 24 CHECK (cover_mosaic_density BETWEEN 8 AND 64),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;`;
