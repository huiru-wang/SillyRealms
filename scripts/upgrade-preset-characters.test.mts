import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { openDatabase } from '../apps/server/src/infrastructure/database/connection.js';
import { bindTransaction } from '../apps/server/src/infrastructure/database/transaction.js';
import { createServices } from '../apps/server/src/services.js';
import { createInitialize } from '../apps/server/src/usecases/initialize.js';
import { createImportWorld } from '../apps/server/src/usecases/import-world.js';
import { upgradeDocument, upgradeDatabase } from './upgrade-preset-characters.mts';

const json = (url: URL) => JSON.parse(readFileSync(url, 'utf8'));
const previous = json(new URL('./fixtures/preset-v1-character-nodes.json', import.meta.url));
function documents(name: string) {
  const current = json(new URL('../data/initial/presets/' + name + '.json', import.meta.url));
  const old = structuredClone(current);
  const v2 = json(new URL('./fixtures/preset-v2-upgrade-nodes.json', import.meta.url))[old.type];
  const known = [...structuredClone(previous[old.type]), ...v2];
  old.config.schemaVersion = 1;
  old.config.nodes = old.config.nodes.flatMap(node => [
    ...(node.id === 'characterInfo' ? [known.find(item => item.id === 'personaInfo')] : []),
    known.find(item => item.id === node.id) ?? node,
  ]);
  // Upgrades preserve this valid legacy spelling even when fresh installations use the shorter default.
  current.config.nodes.find(node => node.id === 'characterInfo').prompt = '{{characters[*]}}';
  return { old, current };
}

for (const name of ['标准叙事', '标准帮答']) test(name + ' upgrades copies and preserves escaped examples and node order', () => {
  const { old, current } = documents(name);
  old.name = current.name = '自定义副本';
  const example = {id: 'example', name: 'example', role: 'system', kind: 'text', enabled: false, prompt: '\\{{characters.content}}'};
  old.config.nodes.splice(1, 0, example);
  current.config.nodes.splice(1, 0, example);
  assert.deepEqual(upgradeDocument(old), current);
  old.config.nodes.find(node => node.id === 'personaInfo').enabled = false;
  example.prompt += ' {{persona.content}} {{characters.content}}';
  assert.throws(() => upgradeDocument(old), error =>
    String(error).includes('personaInfo') && String(error).includes('nodes[1] example') && String(error).includes('需要改写 {{characters.content}}'));
});

test('preflight, backup, revision-checked replacement and reopening the workspace', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sr-character-upgrade-'));
  const file = join(dir, 'database.sqlite'), backup = join(dir, 'original.sqlite');
  try {
    let db = openDatabase(file);
    const { old, current } = documents('标准帮答');
    const insert = db.prepare('INSERT INTO presets(id,type,name,config_json,created_at,updated_at,description) VALUES(?,?,?,?,0,0,?)');
    function store(id: string) { insert.run(id, old.type, id, JSON.stringify(old.config), old.description); }
    store('plain');
    old.config.nodes.find(node => node.id === 'personaInfo').prompt = '保留此指令';
    store('custom');
    db.close();
    await assert.rejects(upgradeDatabase(file, backup), /custom.*revision 1[\s\S]*保留此指令/);
    assert.equal(existsSync(backup), false);
    const doc = { ...current, name: 'custom' };
    doc.config.nodes.push({ id: 'kept', kind: 'text', role: 'system', enabled: true, name: '身份指令', prompt: '保留此指令' });
    const replacements = { custom: { revision: 1, document: doc } };
    await assert.rejects(upgradeDatabase(file, backup, {custom: {...replacements.custom, revision: 2}}), /revision/);
    assert.equal((await upgradeDatabase(file, undefined, replacements)).length, 2);
    assert.equal((await upgradeDatabase(file, backup, replacements)).length, 2);
    assert.deepEqual(await upgradeDatabase(file, backup, replacements), []);
    const original = openDatabase(backup);
    assert.equal(original.prepare('SELECT MIN(revision) AS rev FROM presets').get()?.rev, 1);
    assert.match(String(original.prepare("SELECT config_json FROM presets WHERE id='custom'").get()?.config_json), /personaInfo/);
    original.close();
    db = openDatabase(file);
    try {
      const services = createServices(db, dir);
      await createInitialize({ ...services, initializeComponents: services.components.initialize,
        initialWorlds: [], importWorld: createImportWorld(services), transaction: bindTransaction(db) })();
      const custom = services.presets.require('custom');
      assert.equal(custom.revision, 2);
      assert.equal(custom.config.nodes.at(-1)?.prompt, '保留此指令');
      assert.equal(services.presets.require('plain').config.schemaVersion, 3);
    } finally { db.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

for (const name of ['标准叙事', '标准帮答']) test(name + ' upgrades v2 standard nodes, including disabled and escaped custom source', () => {
  const { current } = documents(name);
  const source = structuredClone(current);
  const frozen = json(new URL('./fixtures/preset-v2-upgrade-nodes.json', import.meta.url))[source.type];
  source.config.schemaVersion = 2;
  source.config.nodes = source.config.nodes.map(node => frozen.find(n => n.id === node.id) ?? node);
  assert.deepEqual(upgradeDocument(source), current);
  const custom = { id:'custom', name:'custom', kind:'text', role:'system', enabled:false, prompt:'\\{{history.summary}}' };
  source.config.nodes.push(custom);
  if (source.type === 'narrative') {
    custom.prompt = String.raw`{{ input.text }} \\{{input.text}} \{{input.text}} {{characters['{{input.text}}'].name}}`;
    assert.equal(upgradeDocument(source).config.nodes.at(-1)?.prompt,
      String.raw`{{user.input}} \\{{user.input}} \{{input.text}} {{characters['{{input.text}}'].name}}`);
  }
  custom.prompt += ' {{history.messages}} {{world.lore}}';
  assert.throws(() => upgradeDocument(source), error =>
    String(error).includes('custom') && String(error).includes('人工确认 {{history.messages}}') && String(error).includes('人工确认 {{world.lore}}'));
});
