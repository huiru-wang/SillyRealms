-- Frozen schema of a fresh SR v7 database, before content initialization.
PRAGMA application_id=0x53525633;
PRAGMA user_version=7;
CREATE TABLE api_model_configs (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) > 0),
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  provider_id TEXT NOT NULL,
  model_id TEXT NOT NULL,
  task_tags_json TEXT NOT NULL
    CHECK (json_valid(task_tags_json) AND json_type(task_tags_json) = 'array'),
  use_proxy INTEGER NOT NULL DEFAULT 0 CHECK (use_proxy IN (0, 1)),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;
CREATE INDEX idx_models_name ON api_model_configs(name, id);
CREATE TABLE agent_definitions (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) > 0),
  source TEXT NOT NULL CHECK (length(source)>0),
  document TEXT NOT NULL CHECK (json_valid(document)
    AND json_type(document) = 'object' AND json_type(document, '$.id') IS NULL),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;
CREATE INDEX idx_definitions_page ON agent_definitions(updated_at DESC, id DESC);
CREATE TABLE app_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  default_agent_id TEXT NOT NULL CHECK(length(trim(default_agent_id))>0),
  default_api_model_config_id TEXT REFERENCES api_model_configs(id) ON DELETE RESTRICT,
  proxy_url TEXT,
  locale TEXT NOT NULL DEFAULT 'zh-CN' CHECK (locale IN ('zh-CN','en','ja')),
  cover_mosaic_density INTEGER NOT NULL DEFAULT 24 CHECK (cover_mosaic_density BETWEEN 8 AND 64),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;
CREATE TABLE sessions (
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
CREATE TABLE threads (
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  id TEXT NOT NULL CHECK (length(id)>0 AND id=trim(id)),
  usage TEXT NOT NULL CHECK (json_valid(usage) AND json_type(usage)='object'),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (session_id,id)
);
CREATE INDEX threads_page ON threads(session_id,created_at DESC,id DESC);
CREATE TABLE runs (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  session_id TEXT NOT NULL,
  thread_id TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('running','stopping','completed','stopped')),
  stop_reason TEXT,
  usage TEXT NOT NULL CHECK (json_valid(usage) AND json_type(usage)='object'),
  context_checkpoint_json TEXT CHECK (context_checkpoint_json IS NULL OR
    (json_valid(context_checkpoint_json) AND json_type(context_checkpoint_json)='object')),
  created_at INTEGER NOT NULL,
  finished_at INTEGER,
  UNIQUE (session_id,thread_id,id),
  FOREIGN KEY (session_id,thread_id) REFERENCES threads(session_id,id) ON DELETE CASCADE,
  CHECK (
    (status IN ('running','stopping') AND finished_at IS NULL AND stop_reason IS NULL)
    OR (status='completed' AND finished_at IS NOT NULL AND stop_reason IS NULL)
    OR (status='stopped' AND finished_at IS NOT NULL AND length(trim(coalesce(stop_reason,'')))>0)
  )
);
CREATE UNIQUE INDEX runs_active ON runs(session_id,thread_id)
  WHERE status IN ('running','stopping');
CREATE INDEX runs_page ON runs(session_id,thread_id,seq DESC);
CREATE INDEX runs_checkpoint ON runs(session_id,thread_id,seq DESC)
  WHERE context_checkpoint_json IS NOT NULL;
CREATE TABLE entries (
  id TEXT PRIMARY KEY NOT NULL,
  session_id TEXT NOT NULL,
  thread_id TEXT NOT NULL,
  run_id TEXT NOT NULL,
  seq INTEGER NOT NULL CHECK (seq>0),
  parent_id TEXT,
  type TEXT NOT NULL CHECK (type IN ('message','context','compaction')),
  role TEXT,
  status TEXT,
  timestamp INTEGER NOT NULL,
  payload TEXT NOT NULL CHECK (json_valid(payload) AND json_type(payload)='object'),
  ext_data TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(ext_data) AND json_type(ext_data)='object'),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (session_id,thread_id,id),
  UNIQUE (session_id,thread_id,seq),
  FOREIGN KEY (session_id,thread_id,run_id) REFERENCES runs(session_id,thread_id,id) ON DELETE CASCADE,
  FOREIGN KEY (session_id,thread_id,parent_id) REFERENCES entries(session_id,thread_id,id)
    DEFERRABLE INITIALLY DEFERRED,
  CHECK ((seq=1 AND parent_id IS NULL) OR (seq>1 AND parent_id IS NOT NULL AND parent_id<>id)),
  CHECK (coalesce(
    (type='context' AND role IS NOT NULL AND length(trim(role))>0 AND status IS NULL
      AND json_extract(payload,'$.message.role')='user'
      AND json_type(payload,'$.message.content')='text'
      AND length(trim(json_extract(payload,'$.message.content')))>0
      AND json_type(payload,'$.message.timestamp')='integer'
      AND json_extract(payload,'$.message.timestamp')=timestamp)
    OR (type='compaction' AND role IS NULL AND status IS NULL
      AND json_type(payload,'$.summary')='text' AND length(trim(json_extract(payload,'$.summary')))>0)
    OR (type='message' AND json_extract(payload,'$.message.role')=role
      AND json_type(payload,'$.message.timestamp')='integer'
      AND json_extract(payload,'$.message.timestamp')=timestamp AND (
        (role='user' AND status='complete' AND json_type(payload,'$.message.content') IN ('text','array'))
        OR (role='assistant' AND status IN ('streaming','complete','partial')
          AND json_type(payload,'$.message.content')='array')
        OR (role='toolResult' AND status IS NULL
          AND json_type(payload,'$.message.content')='array'
          AND json_type(payload,'$.message.toolCallId')='text'
          AND length(trim(json_extract(payload,'$.message.toolCallId')))>0
          AND json_type(payload,'$.message.isError') IN ('true','false')
          AND json_type(ext_data,'$.tool.assistantEntryId')='text'
          AND length(trim(json_extract(ext_data,'$.tool.assistantEntryId')))>0
          AND json_type(ext_data,'$.tool.order')='integer'
          AND json_extract(ext_data,'$.tool.order')>=0
          AND json_extract(ext_data,'$.tool.status') IN ('success','failed','interrupted'))
      )),0))
);
CREATE INDEX entries_parent ON entries(session_id,thread_id,parent_id);
CREATE INDEX entries_by_run ON entries(session_id,thread_id,run_id,seq);
CREATE UNIQUE INDEX entries_user ON entries(session_id,thread_id,run_id)
  WHERE type='message' AND role='user';
CREATE UNIQUE INDEX entries_tool ON entries(session_id,thread_id,run_id,
  json_extract(ext_data,'$.tool.assistantEntryId'),json_extract(payload,'$.message.toolCallId'))
  WHERE type='message' AND role='toolResult';
CREATE INDEX entries_summary ON entries(session_id,thread_id,seq DESC) WHERE type='compaction';
CREATE TABLE run_data (
  run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  namespace TEXT NOT NULL CHECK (length(trim(namespace))>0),
  key TEXT NOT NULL CHECK (length(trim(key))>0),
  value TEXT NOT NULL CHECK (json_valid(value)),
  version INTEGER NOT NULL CHECK (version>0),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (run_id,namespace,key)
) WITHOUT ROWID;
CREATE TABLE worlds (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)>0 AND id=trim(id)),
  revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0),
  spec_version TEXT NOT NULL,
  name TEXT NOT NULL CHECK(length(trim(name))>0),
  publication_json TEXT NOT NULL CHECK(json_valid(publication_json) AND json_type(publication_json)='object'),
  update_source_id TEXT,
  presentation_json TEXT CHECK(presentation_json IS NULL OR
    (json_valid(presentation_json) AND json_type(presentation_json)='object')),
  cover TEXT,
  characters_json TEXT NOT NULL CHECK(json_valid(characters_json) AND json_type(characters_json)='array'),
  openings_json TEXT NOT NULL CHECK(json_valid(openings_json) AND json_type(openings_json)='array'),
  lorebook_json TEXT CHECK(lorebook_json IS NULL OR json_valid(lorebook_json)),
  state_definition_json TEXT CHECK(state_definition_json IS NULL OR json_valid(state_definition_json)),
  ui_json TEXT CHECK(ui_json IS NULL OR (json_valid(ui_json) AND json_type(ui_json)='object')),
  resources_json TEXT CHECK(resources_json IS NULL OR
    (json_valid(resources_json) AND json_type(resources_json)='array')),
  extensions_json TEXT CHECK(extensions_json IS NULL OR json_valid(extensions_json)),
  state TEXT NOT NULL CHECK(json_valid(state) AND json_type(state)='object'),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;
CREATE INDEX worlds_page ON worlds(created_at DESC,id DESC);
CREATE INDEX worlds_name ON worlds(name);
CREATE TABLE tags (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE CHECK(length(trim(name))>0),
  position INTEGER
) STRICT;
CREATE TABLE world_tags (
  world_id TEXT NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL CHECK(sort_order>=0),
  PRIMARY KEY(world_id,tag_id)
) STRICT;
CREATE INDEX world_tags_by_tag ON world_tags(tag_id,world_id);
CREATE TABLE world_sessions (
  session_id TEXT PRIMARY KEY NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  world_id TEXT NOT NULL REFERENCES worlds(id) ON DELETE RESTRICT,
  state TEXT NOT NULL CHECK(json_valid(state) AND json_type(state)='object')
) STRICT;
CREATE INDEX world_sessions_by_world ON world_sessions(world_id,session_id);
CREATE TABLE plugins (
  id TEXT PRIMARY KEY NOT NULL,
  version TEXT NOT NULL,
  source TEXT NOT NULL CHECK(source IN ('builtin','github','local')),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1) AND (source!='builtin' OR enabled=1)),
  deleted INTEGER NOT NULL DEFAULT 0 CHECK(deleted IN (0,1) AND (deleted=0 OR (enabled=0 AND source!='builtin'))),
  metadata TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(metadata) AND json_type(metadata)='object')
);
CREATE TABLE plugin_data (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plugin_id TEXT NOT NULL, scope TEXT NOT NULL CHECK(length(scope)>0),
  scope_id TEXT NOT NULL, key TEXT NOT NULL CHECK(length(key)>0),
  value_json TEXT NOT NULL CHECK(json_valid(value_json)),
  sort INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  UNIQUE(plugin_id,scope,scope_id,key)
);
CREATE INDEX idx_plugin_data_list ON plugin_data(plugin_id,scope,scope_id,sort,id);
