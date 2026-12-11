export const SCHEMA_V35 = `
CREATE TABLE api_model_configs (
    id             TEXT PRIMARY KEY NOT NULL,
    name           TEXT NOT NULL,
    task_tags_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(task_tags_json) AND json_type(task_tags_json) = 'array'),
    provider_id    TEXT NOT NULL,
    model_id       TEXT NOT NULL,
    credential_ref TEXT NOT NULL,
    created_at     INTEGER NOT NULL,
    updated_at     INTEGER NOT NULL
);

CREATE TABLE presets (
    id          TEXT PRIMARY KEY NOT NULL,
    type        TEXT NOT NULL CHECK(length(trim(type)) > 0),
    name        TEXT NOT NULL CHECK(length(trim(name)) > 0),
    description TEXT,
    revision    INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0),
    api_model_config_id TEXT REFERENCES api_model_configs(id) ON DELETE RESTRICT,
    config_json TEXT NOT NULL
                CHECK(json_valid(config_json) AND json_type(config_json) = 'object'),
    created_at  INTEGER NOT NULL,
    updated_at  INTEGER NOT NULL,
    UNIQUE(type, name)
);

CREATE TABLE worlds (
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
    message_render_json         TEXT CHECK(message_render_json IS NULL OR json_valid(message_render_json)),
    components                  TEXT CHECK(components IS NULL OR (json_valid(components) AND json_type(components) = 'array')),
    resources_json TEXT CHECK(resources_json IS NULL OR (json_valid(resources_json) AND json_type(resources_json) = 'array')),
    stage_component             TEXT,
    stage_extensions_json       TEXT CHECK(stage_extensions_json IS NULL OR (json_valid(stage_extensions_json) AND json_type(stage_extensions_json) = 'array')),
    update_source_id            TEXT,
    extensions_json             TEXT CHECK(extensions_json IS NULL OR json_valid(extensions_json)),
    default_preset_id           TEXT REFERENCES presets(id) ON DELETE RESTRICT,
    default_api_model_config_id TEXT REFERENCES api_model_configs(id) ON DELETE RESTRICT,
    state                       TEXT NOT NULL CHECK(json_valid(state) AND json_type(state) = 'object'),
    created_at                  INTEGER NOT NULL,
    updated_at                  INTEGER NOT NULL
);

CREATE TABLE world_tags (
    world_id   TEXT NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
    name       TEXT NOT NULL CHECK(length(trim(name)) > 0),
    sort_order INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(world_id, name)
);

CREATE TABLE sessions (
    id                  TEXT PRIMARY KEY NOT NULL,
    world_id            TEXT NOT NULL REFERENCES worlds(id) ON DELETE RESTRICT,
    runtime_config      TEXT NOT NULL CHECK(json_valid(runtime_config) AND json_type(runtime_config) = 'object'),
    narrative_preset_ref TEXT GENERATED ALWAYS AS (json_extract(runtime_config,'$.narrative_preset_id')) VIRTUAL NOT NULL REFERENCES presets(id) ON DELETE RESTRICT,
    model_ref            TEXT GENERATED ALWAYS AS (json_extract(runtime_config,'$.api_model_config_id')) VIRTUAL REFERENCES api_model_configs(id) ON DELETE RESTRICT,
    user_character_id   TEXT NOT NULL,
    context_activation_json TEXT CHECK(context_activation_json IS NULL OR (json_valid(context_activation_json) AND json_type(context_activation_json) = 'object')),
    tip_entry_id        TEXT,
    title               TEXT,
    state               TEXT NOT NULL CHECK(json_valid(state) AND json_type(state) = 'object'),
    created_at          INTEGER NOT NULL,
    updated_at          INTEGER NOT NULL
);

CREATE TABLE runs (
  page_key INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  session_id TEXT NOT NULL,
  assistant_entry_id TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK (status IN ('running','stopping','completed','stopped')),
  stop_reason TEXT,
  state TEXT CHECK(state IS NULL OR (json_valid(state) AND json_type(state) = 'array')),
  context_config_json TEXT CHECK(context_config_json IS NULL OR (json_valid(context_config_json) AND json_type(context_config_json) = 'object')),
  context_checkpoint_json TEXT CHECK(context_checkpoint_json IS NULL OR (json_valid(context_checkpoint_json) AND json_type(context_checkpoint_json) = 'object')),
  metrics_json TEXT NOT NULL DEFAULT '{"main":null,"summaries":{}}'
    CHECK (json_valid(metrics_json) AND json_type(metrics_json) = 'object'),
  created_at INTEGER NOT NULL,
  finished_at INTEGER,
  CHECK ((status IN ('running','stopping') AND finished_at IS NULL AND stop_reason IS NULL)
      OR (status = 'completed' AND finished_at IS NOT NULL AND stop_reason IS NULL)
      OR (status = 'stopped' AND finished_at IS NOT NULL AND stop_reason IS NOT NULL))
);
CREATE INDEX idx_runs_session_page ON runs(session_id, page_key DESC);
CREATE UNIQUE INDEX idx_runs_session_active ON runs(session_id)
  WHERE status IN ('running','stopping');

CREATE TABLE entries (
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
    UNIQUE(session_id, seq),
    CHECK (
      (type = 'material' AND role IS NOT NULL AND role IN ('lorebook','character') AND material_id IS NOT NULL AND length(trim(material_id)) > 0 AND status IS NULL) OR
      (type = 'compaction' AND role IS NULL AND material_id IS NULL AND status IS NULL) OR
      (type = 'message' AND material_id IS NULL AND role IS NOT NULL AND status IS NOT NULL AND (
        (role = 'user' AND status = 'complete') OR
        (role = 'assistant' AND status IN ('complete','partial'))
      ))
    )
);

CREATE TABLE app_settings (
    locale                      TEXT NOT NULL DEFAULT 'zh-CN' CHECK(locale IN ('zh-CN','en','ja')),
    cover_mosaic_density        INTEGER NOT NULL DEFAULT 24 CHECK(typeof(cover_mosaic_density) = 'integer' AND cover_mosaic_density BETWEEN 8 AND 64),
    id                          INTEGER PRIMARY KEY CHECK(id = 1),
    default_preset_id           TEXT REFERENCES presets(id) ON DELETE RESTRICT,
    default_api_model_config_id TEXT REFERENCES api_model_configs(id) ON DELETE RESTRICT,
    created_at                  INTEGER NOT NULL,
    updated_at                  INTEGER NOT NULL
);

CREATE INDEX idx_worlds_updated ON worlds(updated_at, id);
CREATE INDEX idx_world_preset ON worlds(default_preset_id);
CREATE INDEX idx_world_model ON worlds(default_api_model_config_id);
CREATE INDEX idx_world_tags_name ON world_tags(name, world_id);
CREATE INDEX idx_presets_type_created ON presets(type, created_at, id);
CREATE INDEX idx_sessions_world_updated ON sessions(world_id, updated_at, id);
CREATE INDEX idx_sessions_updated ON sessions(updated_at, id);
CREATE INDEX idx_session_preset ON sessions(narrative_preset_ref);
CREATE INDEX idx_session_model ON sessions(model_ref);
CREATE INDEX idx_entries_parent ON entries(session_id, parent_id);
CREATE UNIQUE INDEX idx_entries_run_user ON entries(session_id,run_id) WHERE type='message' AND role='user';
CREATE INDEX idx_entries_run ON entries(session_id, run_id, seq);
CREATE INDEX idx_entries_role ON entries(session_id, role, seq);

CREATE INDEX idx_worlds_created ON worlds(created_at, id);
CREATE INDEX idx_presets_model ON presets(api_model_config_id);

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

CREATE TABLE world_tag_order (name TEXT PRIMARY KEY NOT NULL, position INTEGER NOT NULL);
`;

// Transfer inherited bindings before removing their only persisted source.
export const MIGRATE_V35 = `
UPDATE sessions SET runtime_config=json_set(runtime_config,'$.api_model_config_id',
  (SELECT api_model_config_id FROM presets WHERE id=sessions.narrative_preset_ref))
WHERE model_ref IS NULL AND EXISTS
  (SELECT 1 FROM presets WHERE id=sessions.narrative_preset_ref AND api_model_config_id IS NOT NULL);
UPDATE presets SET config_json=json_remove(config_json,'$.modelParameters')
WHERE json_type(config_json,'$.modelParameters') IS NOT NULL;
DROP INDEX idx_presets_model;
ALTER TABLE presets DROP COLUMN api_model_config_id;
DROP TABLE plugin_hook_audit;
UPDATE plugins SET settings_json=json_remove(settings_json,'$.hookAuditEnabled');
UPDATE plugins SET settings_json=json_set(json_remove(settings_json,'$.installedHookPending'),'$.installPending',1)
WHERE json_extract(settings_json,'$.installedHookPending')=1;
`;
export const SCHEMA_SQL = SCHEMA_V35 + MIGRATE_V35;
