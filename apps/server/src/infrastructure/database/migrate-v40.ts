import type { DatabaseSync } from 'node:sqlite';
import { TAGS_SQL } from './schema.js';

// Tag objects used in v36–v40, including the independent library ordering.
export const V40_TAGS_SQL = `CREATE TABLE world_tags (
    world_id   TEXT NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
    name       TEXT NOT NULL CHECK(length(trim(name)) > 0),
    sort_order INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(world_id, name)
);
CREATE INDEX idx_world_tags_name ON world_tags(name, world_id);
CREATE TABLE world_tag_order (name TEXT PRIMARY KEY NOT NULL, position INTEGER NOT NULL);`;

export function migrateV40(db: DatabaseSync) {
  db.exec('ALTER TABLE world_tags RENAME TO legacy_world_tags');
  db.exec(TAGS_SQL);
  // An unbound tag can still have a saved library position.
  db.exec(`INSERT INTO tags(type, name, position)
      SELECT 'world', name, position FROM world_tag_order;
    INSERT INTO tags(type, name)
      SELECT DISTINCT 'world', name FROM legacy_world_tags WHERE true
      ON CONFLICT(type, name) DO NOTHING;
    INSERT INTO world_tags(world_id, tag_id, sort_order)
      SELECT w.world_id, t.id, w.sort_order FROM legacy_world_tags w
      JOIN tags t ON t.type='world' AND t.name=w.name;
    DROP TABLE legacy_world_tags;
    DROP TABLE world_tag_order;`);
  if (db.prepare('PRAGMA foreign_key_check(world_tags)').get()) throw Error('SERVER_DATABASE_FOREIGN_KEY_MISMATCH');
}
