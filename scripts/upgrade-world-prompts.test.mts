import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { DATABASE_APPLICATION_ID, openDatabase } from '../apps/server/src/infrastructure/database/connection.ts';
import { SCHEMA_SQL } from '../apps/server/src/infrastructure/database/schema-v21.ts';
import { convertWorld03 } from './convert-world-prompts.mts';
import { migrateWorldPrompts } from './upgrade-world-prompts-db.mts';

const sample = JSON.parse(readFileSync(new URL('../docs/world-card.json', import.meta.url), 'utf8'));
const sprite = { id: 'default', description: '<%- raw %>', asset: 'https://example.org/sprite.webp' };
const characters = [
  { id: 'keeper', name: 'Keeper', user_selectable: true, content: '<%- user.name %>', sprites: [sprite] },
  { id: 'guest', name: 'Guest', sprites: [sprite] },
];
const background = { id: 'keeper-default', type: 'background', prompt: 'Hall', asset: 'https://example.org/hall.webp' };
const source = { spec_version: '0.3', data: { publication: sample.data.publication, name: 'World', characters,
  openings: [{ id: 'opening', name: 'Scene', content: '{{user.name}} arrives.' }],
  lorebook: { entries: [{ id: 'fact', content: '<%- user.id %>' }] }, resources: [background] } };

test('allocates stable resource IDs across types and characters, preserving literal source and optional directories', () => {
  const { card, mapping } = convertWorld03(source);
  assert.deepEqual(mapping.map(m => m.id), ['keeper-default-2', 'guest-default']);
  assert.deepEqual(card.data.resources?.map(r => r.id), ['keeper-default', 'keeper-default-2', 'guest-default']);
  assert.equal(card.data.resources?.[1]?.prompt, sprite.description);
  assert.equal(card.data.characters[0]?.prompt, characters[0]?.content);
  assert.equal(card.data.lorebook?.entries[0]?.prompt, '<%- user.id %>');
  assert.deepEqual(card.data.openings, source.data.openings);
  const { resources: _resources, ...minimal } = source.data;
  const plain = { ...minimal, characters: [{ id: 'p', name: 'P', user_selectable: true }] };
  assert.equal(convertWorld03({ ...source, data: plain }).card.data.resources, undefined);
  assert.deepEqual(convertWorld03({ ...source, data: { ...plain, resources: [] } }).card.data.resources, []);
  assert.equal(characters[0]?.sprites[0]?.id, 'default');
});

test('upgrades worlds and exact historical assets atomically, retains edited prompts and is repeatable', t => {
  const dir = mkdtempSync(join(tmpdir(), 'sr-04-upgrade-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'test.sqlite');
  const db = new DatabaseSync(path);
  const legacy = JSON.parse(readFileSync(new URL('./fixtures/world-03-default-prompts.json', import.meta.url), 'utf8'));
  const custom = { id: 'worldInfo', kind: 'system', prompt: '<%- lorebook.entries[0].content %>' };
  const config = { nodes: [custom, { id: 'characterInfo', kind: 'system', enabled: false, prompt: legacy.narrative.characterInfo }] };
  const history = { vn: { rawXml: '<vn>default</vn>' }, characterSprite: { status: 'success', items: [
    { position: 'left', characterId: 'keeper', spriteId: 'default', asset: sprite.asset },
    { position: 'right', characterId: 'guest', spriteId: 'default', asset: 'https://example.org/retired.webp' },
  ] } };
  db.exec(SCHEMA_SQL);
  db.exec('PRAGMA application_id=' + DATABASE_APPLICATION_ID + '; PRAGMA user_version=21');
  db.prepare("INSERT INTO presets(id,type,name,config_json,created_at,updated_at) VALUES('sr-default-preset','narrative','Custom',?,1,2)")
    .run(JSON.stringify(config));
  const insert = db.prepare(`INSERT INTO worlds(id,spec_version,publication_json,name,characters_json,openings_json,resources_json,state,created_at,updated_at)
    VALUES(?,'0.3',?,'World',?,?,?,'{}',1,2)`);
  for (const id of ['w', 'damaged']) insert.run(id, JSON.stringify(source.data.publication),
    JSON.stringify(id === 'w' ? characters : []), JSON.stringify(source.data.openings), JSON.stringify([background]));
  db.exec(`INSERT INTO sessions(id,world_id,runtime_config,user_character_id,title,state,created_at,updated_at)
    VALUES('s','w','{"narrative_preset_id":"sr-default-preset"}','keeper','Keep','{}',1,2)`);
  db.prepare(`INSERT INTO runs(id,session_id,assistant_entry_id,status,capabilities_json,created_at,finished_at)
    VALUES('r','s','answer','completed',?,1,2)`).run(JSON.stringify(history));
  db.close();

  assert.throws(() => migrateWorldPrompts(path), /damaged/);
  const repair = new DatabaseSync(path);
  assert.equal(repair.prepare('PRAGMA user_version').get()?.user_version, 21);
  assert.equal(repair.prepare('SELECT capabilities_json FROM runs').get()?.capabilities_json, JSON.stringify(history));
  repair.exec("DELETE FROM worlds WHERE id='damaged'");
  repair.close();

  assert.deepEqual(migrateWorldPrompts(path), ['sr-default-preset/worldInfo']);
  assert.deepEqual(migrateWorldPrompts(path), []);
  const current = openDatabase(path);
  try {
    const caps = JSON.parse(String(current.prepare('SELECT capabilities_json FROM runs').get()?.capabilities_json));
    assert.deepEqual(caps, { ...history, characterSprite: { ...history.characterSprite, items: [
      { ...history.characterSprite.items[0], spriteId: 'keeper-default-2' }, history.characterSprite.items[1],
    ] } });
    const row = current.prepare('SELECT config_json,revision FROM presets').get()!;
    assert.equal(row.revision, 2);
    const nodes = JSON.parse(String(row.config_json)).nodes;
    assert.deepEqual(nodes[0], custom);
    assert.equal(nodes[1].enabled, false);
    const preset = JSON.parse(readFileSync(new URL('../data/initial/presets/标准叙事.json', import.meta.url), 'utf8'));
    assert.equal(nodes[1].prompt, preset.config.nodes.find((node: { id: string }) => node.id === 'characterInfo').prompt);
    assert.equal(current.prepare('SELECT title FROM sessions').get()?.title, 'Keep');
    assert.deepEqual(current.prepare('PRAGMA foreign_key_check').all(), []);
  } finally { current.close(); }
});
