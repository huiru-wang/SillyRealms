export const schema = `CREATE TABLE worlds (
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
`;
