import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { DatabaseSync, SQLOutputValue } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { upgradeWorldPromptsDatabase } from '../apps/server/src/infrastructure/database/connection.ts';
import { convertWorld03 } from './convert-world-prompts.mts';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = (name: string) => JSON.parse(readFileSync(resolve(root, name), 'utf8'));
const fields = {
  publication: 'publication_json', characters: 'characters_json', openings: 'openings_json',
  lorebook: 'lorebook_json', resources: 'resources_json', presentation: 'presentation_json',
  state: 'state_definition_json', extensions: 'extensions_json', message_render: 'message_render_json',
  components: 'components',
};
const encode = (value: unknown) => value === undefined ? null : JSON.stringify(value);

function migrateWorld(db: DatabaseSync, row: Record<string, SQLOutputValue>) {
  const data: Record<string, unknown> = { name: row.name };
  for (const [field, column] of Object.entries(fields)) {
    if (row[column] !== null) data[field] = JSON.parse(String(row[column]));
  }
  for (const field of ['cover', 'stage_component']) {
    if (row[field] !== null) data[field] = row[field];
  }
  const { card, mapping } = convertWorld03({ spec_version: row.spec_version, data });
  db.prepare(`
    UPDATE temp.world_conversion SET spec_version=?, characters_json=?, lorebook_json=?, resources_json=? WHERE id=?
  `).run(card.spec_version, encode(card.data.characters), encode(card.data.lorebook), encode(card.data.resources), row.id!);

  if (!mapping.length) return;
  const ids = new Map(mapping.map(m => [JSON.stringify([m.characterId, m.oldId, m.asset]), m.id]));
  const runs = db.prepare(`
    SELECT r.id, r.capabilities_json FROM runs r JOIN sessions s ON r.session_id=s.id
    WHERE s.world_id=? AND json_type(r.capabilities_json,'$.characterSprite.items')='array'
  `).all(row.id!);
  const update = db.prepare('UPDATE runs SET capabilities_json=? WHERE id=?');
  for (const run of runs) {
    const capabilities = JSON.parse(String(run.capabilities_json));
    let changed = false;
    for (const item of capabilities.characterSprite.items) {
      if (!item || typeof item !== 'object') continue;
      const id = ids.get(JSON.stringify([item.characterId, item.spriteId, item.asset]));
      if (id) {
        item.spriteId = id;
        changed = true;
      }
    }
    if (changed) update.run(JSON.stringify(capabilities), run.id!);
  }
}

export function migrateWorldPrompts(path: string): string[] {
  const legacy = read('scripts/fixtures/world-03-default-prompts.json');
  const builtins: { id: string; file: string }[] = read('data/initial/manifest.json').presets;
  const warnings: string[] = [];
  upgradeWorldPromptsDatabase(path, db => {
    for (const row of db.prepare('SELECT * FROM temp.world_conversion').all()) {
      try { migrateWorld(db, row); }
      catch (cause) { throw new Error('世界 ' + row.id + ' 升级失败', { cause }); }
    }
    for (const row of db.prepare('SELECT id,type,config_json FROM presets').all()) {
      const builtin = builtins.find(p => p.id === row.id);
      const defaults = builtin ? read('data/initial/presets/' + builtin.file).config.nodes : [];
      const config = JSON.parse(String(row.config_json));
      let changed = false;
      for (const node of config.nodes) {
        if (typeof node.prompt !== 'string') continue;
        const current = defaults.find((n: {id: string; kind: string}) => n.id === node.id && n.kind === node.kind);
        if (current && node.prompt === legacy[String(row.type)]?.[node.id]) {
          node.prompt = current.prompt;
          changed = true;
        } else if (/\b(?:content|sprites)\b/.test(node.prompt)) {
          warnings.push(row.id + '/' + node.id);
        }
      }
      if (changed) db.prepare('UPDATE presets SET config_json=?, revision=revision+1, updated_at=? WHERE id=?')
        .run(JSON.stringify(config), Date.now(), row.id!);
    }
  });
  return warnings;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [path, ...extra] = process.argv.slice(2);
  if (!path || extra.length) throw Error('db:upgrade-world-prompts <database.sqlite>');
  const database = resolve(root, path);
  const warnings = migrateWorldPrompts(database);
  console.log('已验证 v22 数据库', database);
  if (warnings.length) console.log('需人工核对的预设节点（原文已保留）', warnings.join(', '));
}
