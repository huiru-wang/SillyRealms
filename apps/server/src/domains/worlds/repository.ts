import { parseStoredResources } from './validation.js';
import { transaction } from '../../infrastructure/database/transaction.js';
import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import { encodeJson, type JsonObject, type JsonValue } from '../../infrastructure/database/connection.js';
import type { WorldPresentation, WorldContent, WorldListOptions, WorldPublication, WorldUpdateSource } from './types.js';

/** Decoded storage rows stay inside this module; only the Service exposes domain objects. */
export type WorldContentRow = {
  spec_version: string;
  publication_json: WorldPublication;
  name: string;
  presentation_json: WorldPresentation | null;
  cover: string | null;
  characters_json: JsonValue[];
  openings_json: JsonValue[];
  resources_json: WorldContent['resources'];
  lorebook_json: JsonValue | null;
  state_definition_json: JsonValue | null;
  message_render_json: JsonValue | null;
  components: JsonValue[] | null;
  stage_extensions_json: import('@sillyrealms/sdk/stage-ui').StageExtension[] | null;
  stage_component: string | null;
  extensions_json: JsonValue | null;
  default_preset_id: string | null;
  default_api_model_config_id: string | null;
};
export type WorldRow = WorldContentRow & {
  id: string; updateSourceId?: string; revision: number; state: JsonObject; tags: string[]; created_at: number; updated_at: number;
};
const contentColumns = [
  'spec_version', 'publication_json', 'name', 'presentation_json', 'cover', 'characters_json', 'openings_json', 'resources_json',
  'lorebook_json', 'state_definition_json', 'message_render_json', 'components',
  'stage_component', 'stage_extensions_json', 'extensions_json', 'default_preset_id', 'default_api_model_config_id',
] as const;
const nullableJsonFields = new Set(['publication_json', 'presentation_json', 'lorebook_json', 'state_definition_json', 'message_render_json', 'extensions_json']);

function contentValues(input: WorldContentRow): SQLInputValue[] {
  return contentColumns.map(field => {
    const value = input[field];
    if (field === 'characters_json' || field === 'openings_json') return encodeJson(value, 'array');
    if (field === 'components' || field === 'resources_json' || field === 'stage_extensions_json') return value === null ? null : encodeJson(value, 'array');
    if (nullableJsonFields.has(field)) return value === null ? null : encodeJson(value);
    return value as SQLInputValue;
  });
}

/** Normalize previously installed world definitions on read. Imports use the strict author schema. */
function storedCharacters(json: string): JsonValue[] {
  const characters: JsonValue[] = JSON.parse(json);
  return characters.map(character => {
    if (!character || typeof character !== 'object' || Array.isArray(character) || !Object.hasOwn(character, 'order')) return character;
    const { order, load, ...fields } = character;
    if (typeof order !== 'number' || (load != null && (typeof load !== 'object' || Array.isArray(load)))) return character;
    return { ...fields, load: { order, ...load } };
  });
}

/** Module-private persistence; each transaction contains only worlds and world_tags SQL. */
export class WorldRepository {
  constructor(private readonly db: DatabaseSync) {}


  importCandidates(id: string, name: string) {
    const rows = this.db.prepare(`
      SELECT id, name, revision, created_at, json_extract(publication_json, '$.release.version') AS version
      FROM worlds WHERE id = ? OR name = ? ORDER BY created_at DESC, id
    `).all(id, name.trim());
    return rows.map(row => ({
      id: String(row.id), name: String(row.name), version: String(row.version),
      revision: Number(row.revision), createdAt: Number(row.created_at),
    }));
  }

  namesByIds(ids: readonly string[]): Map<string, string> {
    const rows = this.db.prepare('SELECT id, name FROM worlds WHERE id IN (SELECT value FROM json_each(?))')
      .all(JSON.stringify(ids));
    return new Map(rows.map(row => [String(row.id), String(row.name)]));
  }

  exists(id: string): boolean {
    return this.db.prepare('SELECT 1 FROM worlds WHERE id = ?').get(id) !== undefined;
  }

  fileIdentity(id: string) {
    const row = this.db.prepare(`
      SELECT revision,
        json_extract(publication_json, '$.release.version') AS version FROM worlds WHERE id = ?
    `).get(id);
    return row ? { id, revision: Number(row.revision), version: String(row.version) } : null;
  }

  get(id: string): WorldRow | null {
    const row = this.db.prepare('SELECT * FROM worlds WHERE id = ?').get(id);
    if (!row) return null;
    const nullableJson = (key: string): JsonValue | null =>
      row[key] === null ? null : JSON.parse(String(row[key])) as JsonValue;
    return {
      ...(row.update_source_id ? {updateSourceId: String(row.update_source_id)} : {}),
      id: String(row.id), revision: Number(row.revision),
      spec_version: String(row.spec_version),
      publication_json: JSON.parse(String(row.publication_json)) as WorldPublication,
      name: String(row.name),
      presentation_json: nullableJson('presentation_json') as WorldPresentation | null,
      cover: row.cover === null ? null : String(row.cover),
      characters_json: storedCharacters(String(row.characters_json)),
      openings_json: JSON.parse(String(row.openings_json)) as JsonValue[],
      resources_json: parseStoredResources(nullableJson('resources_json')),
      lorebook_json: nullableJson('lorebook_json'),
      state_definition_json: nullableJson('state_definition_json'),
      message_render_json: nullableJson('message_render_json'),
      components: nullableJson('components') as JsonValue[] | null,
      stage_extensions_json: nullableJson('stage_extensions_json') as WorldContentRow['stage_extensions_json'],
      stage_component: row.stage_component === null ? null : String(row.stage_component),
      extensions_json: nullableJson('extensions_json'),
      default_preset_id: row.default_preset_id === null ? null : String(row.default_preset_id),
      default_api_model_config_id: row.default_api_model_config_id === null ? null : String(row.default_api_model_config_id),
      state: JSON.parse(String(row.state)) as JsonObject,
      tags: this.db.prepare('SELECT name FROM world_tags WHERE world_id = ? ORDER BY sort_order, name').all(id)
        .map(tag => String(tag.name)),
      created_at: Number(row.created_at),
      updated_at: Number(row.updated_at),
    };
  }

  listUpdateSources(): WorldUpdateSource[] {
    return this.db.prepare("SELECT id, coalesce(update_source_id,id) AS source_id, json_extract(publication_json,'$.update_url') AS update_url FROM worlds WHERE publication_json IS NOT NULL AND json_type(publication_json,'$.update_url')='text' ORDER BY id")
      .all().map(row => ({ worldId: String(row.id), sourceId: String(row.source_id), updateUrl: String(row.update_url) }));
  }

  listUsingDefaultPreset(presetId: string) {
    return this.db.prepare('SELECT id, name FROM worlds WHERE default_preset_id = ? ORDER BY name, id')
      .all(presetId).map(row => ({ id: String(row.id), name: String(row.name) }));
  }

  list(options: WorldListOptions): WorldRow[] {
    return this.listSummaries(options).map(row => this.get(row.id)!);
  }

  listSummaries({ q, tag, before, limit = 50, offset = 0 }: WorldListOptions) {
    const conditions: string[] = [], args: SQLInputValue[] = [];
    if (q) { conditions.push('instr(w.name, ?) > 0'); args.push(q); }
    const selected = [...new Set(typeof tag === 'string' ? [tag] : tag)];
    if (selected.length) {
      conditions.push(`w.id IN (SELECT world_id FROM world_tags WHERE name IN (SELECT value FROM json_each(?))
        GROUP BY world_id HAVING count(*) = ?)`);
      args.push(JSON.stringify(selected), selected.length);
    }
    if (before) { conditions.push('(w.created_at < ? OR (w.created_at = ? AND w.id < ?))'); args.push(before.createdAt, before.createdAt, before.id); }
    const filter = conditions.length ? ' WHERE ' + conditions.join(' AND ') : '';
    const rows = this.db.prepare("SELECT w.id,w.name,w.update_source_id,w.publication_json,w.cover,CASE WHEN json_type(w.extensions_json,'$.cover_mosaic_enabled')='true' THEN 1 ELSE 0 END AS cover_mosaic_enabled,w.created_at,w.updated_at FROM worlds w" + filter + ' ORDER BY w.created_at DESC,w.id DESC LIMIT ? OFFSET ?').all(...args, limit, offset);
    const tags = new Map<string, string[]>();
    if (rows.length) {
      for (const row of this.db.prepare('SELECT world_id,name FROM world_tags WHERE world_id IN (' + rows.map(() => '?').join(',') + ') ORDER BY world_id,sort_order,name').all(...rows.map(row => String(row.id)))) {
        const id = String(row.world_id); const values = tags.get(id) ?? []; values.push(String(row.name)); tags.set(id, values);
      }
    }
    return rows.map(row => ({ ...(row.update_source_id ? {updateSourceId: String(row.update_source_id)} : {}), id: String(row.id), name: String(row.name), publication: JSON.parse(String(row.publication_json)) as WorldPublication, cover: row.cover === null ? null : String(row.cover), cover_mosaic_enabled: Number(row.cover_mosaic_enabled) === 1, tags: tags.get(String(row.id)) ?? [], created_at: Number(row.created_at), updated_at: Number(row.updated_at) }));
  }

  updateManagement(id: string, patch: { name?: string; extensions_json?: JsonObject; default_preset_id?: string | null; default_api_model_config_id?: string | null }, tags: string[] | undefined, revision: number): WorldRow | null {
    return transaction(this.db, () => {
      const changes = Object.entries(patch);
      const assignments = changes.map(([key]) => key + '=?');
      assignments.push('revision=revision+1', 'updated_at=?');
      const result = this.db.prepare('UPDATE worlds SET ' + assignments.join(',') + ' WHERE id=? AND revision=?')
        .run(...changes.map(([key, value]) => key === 'extensions_json' ? encodeJson(value, 'object') : value as SQLInputValue), Date.now(), id, revision);
      if (!result.changes) return null;
      if (tags !== undefined) this.writeTags(id, tags);
      return this.get(id)!;
    });
  }

  create(id: string, content: WorldContentRow, tags: readonly string[], value: JsonObject, updateSourceId?: string): WorldRow {
    const values = contentValues(content);
    const state = encodeJson(value, 'object');
    return transaction(this.db, () => {
      const now = Date.now();
      const fields = ['id', 'update_source_id', ...contentColumns, 'state', 'created_at', 'updated_at'];
      this.db.prepare('INSERT INTO worlds (' + fields.join(', ') + ') VALUES (' + fields.map(() => '?').join(', ') + ')')
        .run(id, updateSourceId ?? null, ...values, state, now, now);
      this.writeTags(id, tags);
      return this.get(id)!;
    });
  }

  update(id: string, content: WorldContentRow, tags?: readonly string[]): WorldRow {
    const values = contentValues(content);
    return transaction(this.db, () => {
      this.db.prepare('UPDATE worlds SET ' + contentColumns.map(field => field + ' = ?').join(', ') + ', revision=revision+1, updated_at = ? WHERE id = ?')
        .run(...values, Date.now(), id);
      if (tags !== undefined) this.writeTags(id, tags);
      return this.get(id)!;
    });
  }

  replaceContent(id: string, content: WorldContentRow, expectedRevision: number, updateSourceId?: string): WorldRow | null {
    const values = contentValues(content);
    return transaction(this.db, () => {
      const result = this.db.prepare('UPDATE worlds SET ' + contentColumns.map(field => field + '=?').join(',') + ', update_source_id=?, revision=revision+1, updated_at=? WHERE id=? AND revision=?')
        .run(...values, updateSourceId ?? null, Date.now(), id, expectedRevision);
      return result.changes ? this.get(id)! : null;
    });
  }

  listTags(): { name: string; world_count: number }[] {
    return this.db.prepare(`SELECT t.name, count(*) AS world_count FROM world_tags t
      LEFT JOIN world_tag_order o ON o.name=t.name
      GROUP BY t.name ORDER BY o.position IS NULL, o.position, t.name`).all()
      .map(row => ({ name: String(row.name), world_count: Number(row.world_count) }));
  }

  moveTag(name: string, target: string, after: boolean): void {
    transaction(this.db, () => {
      const names = this.listTags().map(tag => tag.name);
      const from = names.indexOf(name), to = names.indexOf(target);
      if (from < 0 || to < 0 || from === to) return;
      names.splice(from, 1);
      names.splice(names.indexOf(target) + Number(after), 0, name);
      this.db.exec('DELETE FROM world_tag_order');
      const insert = this.db.prepare('INSERT INTO world_tag_order(name,position) VALUES (?,?)');
      names.forEach((tag, position) => insert.run(tag, position));
    });
  }

  deleteTag(name: string, assertWritable: (worldId: string) => void): void {
    transaction(this.db, () => {
      const affected = this.db.prepare('SELECT world_id FROM world_tags WHERE name=?').all(name);
      for (const row of affected) assertWritable(String(row.world_id));
      this.db.prepare(`UPDATE worlds SET revision=revision+1,updated_at=?
        WHERE id IN (SELECT world_id FROM world_tags WHERE name=?)`).run(Date.now(), name);
      this.db.prepare('DELETE FROM world_tags WHERE name=?').run(name);
      this.db.prepare('DELETE FROM world_tag_order WHERE name=?').run(name);
    });
  }

  delete(id: string): boolean {
    return Number(this.db.prepare('DELETE FROM worlds WHERE id = ?').run(id).changes) > 0;
  }

  getState(worldId: string): JsonObject | null {
    const row = this.db.prepare('SELECT state FROM worlds WHERE id=?').get(worldId);
    return row ? JSON.parse(String(row.state)) as JsonObject : null;
  }

  setState(worldId: string, value: JsonObject): JsonObject | null {
    const state = encodeJson(value, 'object');
    const result = this.db.prepare('UPDATE worlds SET state=?,updated_at=? WHERE id=?')
      .run(state, Date.now(), worldId);
    return result.changes ? JSON.parse(state) as JsonObject : null;
  }

  private writeTags(id: string, tags: readonly string[]): void {
    this.db.prepare('DELETE FROM world_tags WHERE world_id = ?').run(id);
    const insert = this.db.prepare('INSERT INTO world_tags (world_id, name, sort_order) VALUES (?, ?, ?)');
    tags.forEach((name, index) => insert.run(id, name, index));
  }
}
