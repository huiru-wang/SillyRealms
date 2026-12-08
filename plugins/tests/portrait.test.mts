import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '../../apps/server/src/infrastructure/database/connection.ts';
import { bindTransaction } from '../../apps/server/src/infrastructure/database/transaction.ts';
import { renderTemplates } from '../../apps/server/src/infrastructure/template-runtime/index.ts';
import { createServices } from '../../apps/server/src/app/services.ts';
import { createApp } from '../../apps/server/src/app/create-app.ts';
import { createUsecases } from '../../apps/server/src/app/usecases.ts';
import { EventHub } from '../../apps/server/src/infrastructure/events/event-hub.ts';
import { splitNarrative } from '../../apps/server/src/domains/plugins/index.ts';

import { readInnFixture } from './inn-fixture.mjs';

const root = new URL('../../', import.meta.url);
const id = 'sillyrealms/character-sprite';
const load = (path: string) => JSON.parse(readFileSync(new URL(path, root), 'utf8'));

test('character-sprite installation, output protocol and confirmed reinstall preserve valid Run data', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sr-portrait-test-'));
  const db = openDatabase(':memory:');
  try {
    const services = createServices(db, dir);
    const plugins = services.plugins;
    await plugins.initialize();
    const events = new EventHub();
    const usecases = createUsecases({services, events, transaction: bindTransaction(db)});
    const app = createApp({services, events, usecases});
    async function upload(confirmation?: string) {
      const name = 'character-sprite-1.5.1.zip';
      const bytes = readFileSync(new URL('data/initial/plugins/' + name, root));
      const body = new FormData();
      body.set('file', new Blob([new Uint8Array(bytes)]), name);
      if (confirmation) body.set('confirmation', confirmation);
      return app.request('/api/v1/plugins/install', {method:'POST', body});
    }
    assert.equal(plugins.requirePlugin(id).enabled, true);
    plugins.enable('sillyrealms/action-suggestions', false);
    const {world} = await readInnFixture();
    const nodes = load('data/initial/presets/标准叙事.json').config.nodes.filter(
      (node: {id: string}) => ['characterInfo', 'worldResources', 'userInput'].includes(node.id));
    const rendered = await renderTemplates({ nodes, bodies: [], data: {
      characters: world.characters.map(({id, name}: {id: string; name: string}) => ({id, name})),
      resources: world.resources, user: {input: '请继续。'}, lorebook: {entries: []},
    } });
    const resources = rendered[nodes.findIndex((node: {id: string}) => node.id === 'worldResources')];
    const block = (ids: unknown) => '<sr_ext_character_sprite>\n' + JSON.stringify(ids, null, 2) + '\n</sr_ext_character_sprite>';
    const keeper = 'keeper:cooking';
    const yuer = 'li-yuer:default';
    const niaoer = 'li-niaoer:serving';
    let attempt = 0;
    async function turn({enabled = true, catalogue = resources, characters, output}: {enabled?: boolean; catalogue?: string; characters?: string; output: string}) {
      const runId = 'r' + ++attempt, executionId = 'a' + attempt;
      db.prepare("INSERT INTO runs(id,session_id,assistant_entry_id,status,created_at,finished_at) VALUES(?,'s',?,'completed',1,2)").run(runId, executionId);
      const input = {messageId: 'u', text: '请继续。'};
      const events: string[] = [];
      const hooks = plugins.freeze({kind:'narrative',sessionId:'s',mode:'model',latestRunId:runId,executionId,input},
        new AbortController().signal, e => events.push(e.event));
      const map = new Map(nodes.map((node: {id: string; role: string}, index: number) => [
        node.id, {id:node.id,kind:'system',enabled:node.id !== 'worldResources' || enabled,
          messages:[{message:{role:node.role,content:node.id === 'worldResources' ? catalogue : node.id === 'characterInfo' ? characters ?? rendered[index] : rendered[index]}}]},
      ] as const));
      await hooks.afterRender(map, input);
      hooks.release();
      hooks.notifyOutput('故事。' + output);
      await plugins.drainOutput();
      return {request:map.get('userInput').messages[0].message.content, record:plugins.runRecord(id, 's', runId)?.data, events};
    }
    const catalogue = await (await app.request('/api/v1/plugins/stage-components')).json();
    const pkg = catalogue.data.plugins.find((item: {packageId:string}) => item.packageId === id);
    assert.deepEqual(pkg.extensions.map(entry => entry.slot), ['composer.button', 'floating']);
    const result = await turn({output:block(['missing:sad', 'hall-morning', 'cooking', null,
      {characterId:keeper}, keeper, yuer, niaoer, 'keeper:tea', keeper])});
    assert.ok(result.request.includes('按照sr_ext_character_sprite协议输出：\n<sr_ext_character_sprite>\n["characterId:default", "characterId:sad"]\n</sr_ext_character_sprite>'));
    assert.deepEqual(result.record, {spriteIds:[keeper, yuer, niaoer]});
    assert.ok(result.events.includes('plugin.runData.committed'));
    assert.equal(splitNarrative('故事。' + block([keeper])).content, '故事。');
    for (const options of [{enabled:false}, {characters:'[]'}, {characters:'- id: visitor'}, {catalogue:''}, {catalogue:'【场景背景】\n- keeper:tea：背景'}]) {
      const skipped = await turn({...options,output:block([keeper])});
      assert.equal(skipped.request, '请继续。');
      assert.equal(skipped.record, undefined);
    }
    for (const output of ['没有指令', block([]), block({characterId:'keeper',spriteId:'cooking'}), block(keeper),
      block(['unknown:sad']), block([keeper]) + block([yuer]), '<sr_ext_character_sprite>[',
      '<sr_ext_character_sprite>[broken]</sr_ext_character_sprite>']) {
      assert.equal((await turn({output})).record, undefined);
    }
    const legacy = await turn({catalogue:'【sprite】\n- keeper-tea：斟茶', output:block(['keeper-tea'])});
    assert.deepEqual(legacy.record, {spriteIds:['keeper-tea']});
    const overwrite = await upload();
    assert.equal(overwrite.status, 409);
    const {data: confirmation} = await overwrite.json();
    const installed = await upload(confirmation.token);
    assert.equal(installed.status, 200, await installed.text());
    assert.deepEqual(plugins.runRecord(id, 's', 'r1')?.data, result.record);
  } finally {
    db.close();
    rmSync(dir, {recursive:true,force:true});
  }
});
