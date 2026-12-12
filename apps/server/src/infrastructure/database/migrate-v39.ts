import type { DatabaseSync } from 'node:sqlite';

// The world table and its model index had the same definition in v36–v39.
export const V39_WORLDS_SQL = `CREATE TABLE worlds (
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
)`;
export const V39_WORLD_MODEL_INDEX_SQL = 'CREATE INDEX idx_world_model ON worlds(default_api_model_config_id)';

export function migrateV39(db: DatabaseSync) {
  db.exec('DROP INDEX idx_world_model; ALTER TABLE worlds DROP COLUMN default_api_model_config_id');
}
