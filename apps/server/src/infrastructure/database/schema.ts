
export const ENTRIES_SQL = `CREATE TABLE entries (
  id TEXT PRIMARY KEY NOT NULL,
  session_id TEXT NOT NULL,
  thread_id TEXT NOT NULL,
  parent_id TEXT,
  run_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('message','material','compaction')),
  role TEXT,
  timestamp INTEGER NOT NULL,
  payload TEXT NOT NULL CHECK (json_valid(payload) AND json_type(payload)='object'),
  ext_data TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(ext_data) AND json_type(ext_data)='object'),
  status TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(session_id,thread_id,id),
  UNIQUE(session_id,thread_id,seq),
  FOREIGN KEY(session_id,thread_id,run_id) REFERENCES runs(session_id,thread_id,id) ON DELETE CASCADE,
  FOREIGN KEY(session_id,thread_id,parent_id) REFERENCES entries(session_id,thread_id,id) DEFERRABLE INITIALLY DEFERRED,
  CHECK (COALESCE(
    (type='material' AND role IS NULL AND status IS NULL
      AND json_type(payload,'$.text')='text'
      AND json_type(payload,'$.details')='array'
      AND json_array_length(payload,'$.details')=1
      AND json_extract(payload,'$.details[0].kind') IN ('character','lorebook')
      AND json_type(payload,'$.details[0].id')='text'
      AND length(trim(json_extract(payload,'$.details[0].id')))>0)
    OR (type='compaction' AND role IS NULL AND status IS NULL
      AND json_type(payload,'$.summary')='text')
    OR (type='message' AND json_extract(payload,'$.message.role')=role
      AND json_type(payload,'$.message.timestamp')='integer'
      AND json_extract(payload,'$.message.timestamp')=timestamp AND (
        (role='user' AND status='complete'
          AND json_type(payload,'$.message.content') IN ('text','array'))
        OR (role='assistant' AND status IN ('streaming','complete','partial')
          AND json_type(payload,'$.message.content')='array')
        OR (role='toolResult' AND status IS NULL
          AND json_type(payload,'$.message.content')='array'
          AND json_type(payload,'$.message.isError') IN ('true','false')
          AND json_type(payload,'$.message.toolCallId')='text'
          AND length(trim(json_extract(payload,'$.message.toolCallId')))>0
          AND json_type(ext_data,'$.tool.assistantEntryId')='text'
          AND length(trim(json_extract(ext_data,'$.tool.assistantEntryId')))>0
          AND json_type(ext_data,'$.tool.order')='integer'
          AND json_extract(ext_data,'$.tool.order')>=0
          AND json_extract(ext_data,'$.tool.status') IN ('success','failed','interrupted'))
      )), 0))
);`;

export const ENTRY_INDEXES_SQL = `CREATE UNIQUE INDEX idx_entries_tool_result ON entries(
  session_id, thread_id, run_id,
  json_extract(ext_data,'$.tool.assistantEntryId'),
  json_extract(payload,'$.message.toolCallId')
) WHERE type='message' AND role='toolResult';
CREATE INDEX idx_entries_parent ON entries(session_id,thread_id, parent_id);
CREATE UNIQUE INDEX idx_entries_run_user ON entries(session_id,thread_id,run_id) WHERE type='message' AND role='user';
CREATE INDEX idx_entries_run ON entries(session_id,thread_id, run_id, seq);
CREATE INDEX idx_entries_compaction ON entries(session_id,thread_id,seq DESC) WHERE type='compaction';
CREATE INDEX idx_entries_role ON entries(session_id,thread_id, role, seq);`;

export const RUNS_SQL = `CREATE TABLE runs (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  session_id TEXT NOT NULL,
  thread_id TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('running','stopping','completed','stopped')),
  stop_reason TEXT,
  context_checkpoint_json TEXT CHECK(context_checkpoint_json IS NULL OR (json_valid(context_checkpoint_json) AND json_type(context_checkpoint_json) = 'object')),
  usage TEXT NOT NULL DEFAULT '{"inputTokens":0,"outputTokens":0,"totalTokens":0,"cacheReadTokens":0,"cacheWriteTokens":0,"complete":true}'
    CHECK(json_valid(usage) AND json_type(usage)='object'),
  created_at INTEGER NOT NULL,
  finished_at INTEGER,
  UNIQUE(session_id,thread_id,id),
  FOREIGN KEY(session_id,thread_id) REFERENCES threads(session_id,id) ON DELETE CASCADE,
  CHECK ((status IN ('running','stopping') AND finished_at IS NULL AND stop_reason IS NULL)
      OR (status = 'completed' AND finished_at IS NOT NULL AND stop_reason IS NULL)
      OR (status = 'stopped' AND finished_at IS NOT NULL AND stop_reason IS NOT NULL))
);
CREATE INDEX idx_runs_thread_page ON runs(session_id,thread_id, seq DESC);
CREATE UNIQUE INDEX idx_runs_thread_active ON runs(session_id,thread_id)
  WHERE status IN ('running','stopping');
CREATE INDEX idx_runs_checkpoint ON runs(session_id,thread_id,seq DESC) WHERE context_checkpoint_json IS NOT NULL;
CREATE INDEX idx_runs_settled ON runs(session_id,thread_id,seq DESC) WHERE status IN ('completed','stopped');

CREATE TABLE run_data (
  run_id      TEXT NOT NULL,
  namespace   TEXT NOT NULL CHECK(length(namespace) > 0),
  key         TEXT NOT NULL CHECK(length(key) > 0),
  value       TEXT NOT NULL CHECK(json_valid(value)),
  version     INTEGER NOT NULL DEFAULT 1 CHECK(version > 0),
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,

  PRIMARY KEY (run_id, namespace, key),
  FOREIGN KEY (run_id) REFERENCES runs(id) ON DELETE CASCADE
) WITHOUT ROWID;

CREATE INDEX idx_run_data_namespace_key
  ON run_data(namespace, key, run_id);
`;

export const WORLDS_SQL = `CREATE TABLE worlds (
    id                          TEXT PRIMARY KEY NOT NULL,
    spec_version                TEXT NOT NULL,
    publication_json            TEXT NOT NULL CHECK(json_valid(publication_json) AND json_type(publication_json) = 'object'),
    revision                    INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0),
    name                        TEXT NOT NULL,
    presentation_json           TEXT CHECK(presentation_json IS NULL OR (json_valid(presentation_json) AND json_type(presentation_json) = 'object')),
    cover                       TEXT,
    characters_json             TEXT NOT NULL
                                CHECK(json_valid(characters_json) AND json_type(characters_json) = 'array'),
    openings_json               TEXT NOT NULL
                                CHECK(json_valid(openings_json) AND json_type(openings_json) = 'array'),
    lorebook_json                TEXT CHECK(lorebook_json IS NULL OR json_valid(lorebook_json)),
    state_definition_json       TEXT CHECK(state_definition_json IS NULL OR json_valid(state_definition_json)),
    ui_json                     TEXT CHECK(ui_json IS NULL OR (json_valid(ui_json) AND json_type(ui_json) = 'object')),
    resources_json              TEXT CHECK(resources_json IS NULL OR (json_valid(resources_json) AND json_type(resources_json) = 'array')),
    update_source_id            TEXT,
    extensions_json             TEXT CHECK(extensions_json IS NULL OR json_valid(extensions_json)),
    state                       TEXT NOT NULL CHECK(json_valid(state) AND json_type(state) = 'object'),
    created_at                  INTEGER NOT NULL,
    updated_at                  INTEGER NOT NULL
)`;

export const TAGS_SQL = `CREATE TABLE tags (
    id       INTEGER PRIMARY KEY,
    type     TEXT NOT NULL CHECK(length(trim(type)) > 0),
    name     TEXT NOT NULL CHECK(length(trim(name)) > 0),
    position INTEGER,
    UNIQUE(type, name)
);
CREATE TABLE world_tags (
    world_id   TEXT NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
    tag_id     INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
    sort_order INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(world_id, tag_id)
);
CREATE INDEX idx_world_tags_tag ON world_tags(tag_id, world_id);`;

export const MODEL_PROXY_COLUMN = 'use_proxy INTEGER NOT NULL DEFAULT 0 CHECK(use_proxy IN (0,1))';
export const PROJECT_PROXY_COLUMN = 'proxy_url TEXT';

export const SCHEMA_SQL = `
CREATE TABLE api_model_configs (
    id             TEXT PRIMARY KEY NOT NULL,
    name           TEXT NOT NULL,
    task_tags_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(task_tags_json) AND json_type(task_tags_json) = 'array'),
    provider_id    TEXT NOT NULL,
    model_id       TEXT NOT NULL,
    credential_ref TEXT NOT NULL,
    created_at     INTEGER NOT NULL,
    updated_at     INTEGER NOT NULL
, ${MODEL_PROXY_COLUMN});

${WORLDS_SQL};

${TAGS_SQL}

CREATE TABLE threads (
  session_id   TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  id           TEXT NOT NULL CHECK(length(id) > 0 AND id = trim(id)),
  tip_entry_id TEXT,
  usage        TEXT NOT NULL CHECK(json_valid(usage) AND json_type(usage) = 'object'),
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL,
  PRIMARY KEY(session_id, id),
  FOREIGN KEY(session_id, id, tip_entry_id)
    REFERENCES entries(session_id, thread_id, id) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX idx_threads_page ON threads(session_id, created_at DESC, id DESC);

CREATE TABLE agent_definitions (
  id         TEXT PRIMARY KEY NOT NULL CHECK(length(id) > 0),
  document   TEXT NOT NULL CHECK(json_valid(document) AND json_type(document) = 'object'),
  revision   INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX idx_agent_definitions_updated ON agent_definitions(updated_at DESC,id DESC);

CREATE TABLE sessions (
    id                  TEXT PRIMARY KEY NOT NULL,
    world_id            TEXT NOT NULL REFERENCES worlds(id) ON DELETE RESTRICT,
    runtime_config      TEXT NOT NULL CHECK(json_valid(runtime_config) AND json_type(runtime_config) = 'object'),
    model_ref            TEXT GENERATED ALWAYS AS (json_extract(runtime_config,'$.api_model_config_id')) VIRTUAL REFERENCES api_model_configs(id) ON DELETE RESTRICT,
    user_character_id   TEXT NOT NULL,
    title               TEXT,
    state               TEXT NOT NULL CHECK(json_valid(state) AND json_type(state) = 'object'),
    created_at          INTEGER NOT NULL,
    updated_at          INTEGER NOT NULL
);

${RUNS_SQL}

${ENTRIES_SQL}

CREATE TABLE app_settings (
    locale                      TEXT NOT NULL DEFAULT 'zh-CN' CHECK(locale IN ('zh-CN','en','ja')),
    cover_mosaic_density        INTEGER NOT NULL DEFAULT 24 CHECK(typeof(cover_mosaic_density) = 'integer' AND cover_mosaic_density BETWEEN 8 AND 64),
    id                          INTEGER PRIMARY KEY CHECK(id = 1),
    default_agent_id            TEXT,
    default_api_model_config_id TEXT REFERENCES api_model_configs(id) ON DELETE RESTRICT,
    created_at                  INTEGER NOT NULL,
    updated_at                  INTEGER NOT NULL
, ${PROJECT_PROXY_COLUMN});

CREATE INDEX idx_worlds_updated ON worlds(updated_at, id);
CREATE INDEX idx_sessions_world_updated ON sessions(world_id, updated_at, id);
CREATE INDEX idx_sessions_updated ON sessions(updated_at, id);
CREATE INDEX idx_sessions_agent ON sessions(json_extract(runtime_config,'$.agent_id'));
CREATE INDEX idx_session_model ON sessions(model_ref);
${ENTRY_INDEXES_SQL}

CREATE INDEX idx_worlds_created ON worlds(created_at, id);

CREATE TABLE plugins (
  id TEXT PRIMARY KEY NOT NULL,
  version TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
  settings_json TEXT NOT NULL DEFAULT '{}'
    CHECK (json_valid(settings_json) AND json_type(settings_json) = 'object')
);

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
