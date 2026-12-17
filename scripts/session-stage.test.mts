import {fixtureOfficialId, testPluginDistribution} from '../apps/server/src/testing/plugin-distribution.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../apps/server/src/app/create-app.ts';
import { createServices } from '../apps/server/src/app/services.ts';
import { createUsecases } from '../apps/server/src/app/usecases.ts';
import { createImportWorld, type WorldCard } from '../apps/server/src/domains/worlds/index.ts';
import { openDatabase } from '../apps/server/src/infrastructure/database/connection.ts';
import { bindTransaction } from '../apps/server/src/infrastructure/database/transaction.ts';
import { EventHub } from '../apps/server/src/infrastructure/events/event-hub.ts';
import { memoryCredentials } from '../apps/server/src/testing/credentials.ts';
import { ComponentScopes } from '../apps/web/src/stage-host/component-scopes.ts';
import { createBindings } from '../packages/sr-sdk/src/stage/capabilities.ts';
import { sessionOperations } from '../apps/web/src/stage-host/commands.ts';
import { readSessionEvents } from '../apps/web/src/transport/session-events.ts';
import { stageTestProvider } from '../apps/server/src/domains/agent/testing/stage-provider.ts';
import type { StageEvent, WireEvent } from '../packages/sr-sdk/src/stage-contract.ts';
import { SessionRuntime } from '../packages/sr-sdk/src/stage/runtime.ts';

test(
  'installed official world, session SDK, bound routes and SSE share committed execution identities',
  { timeout: 15000 },
  async () => {
    const db = openDatabase(':memory:'),
      root = mkdtempSync(join(tmpdir(), 'sr-launch-session-'));
    const literalBlocks = '<state_update>{"path":"收支账","value":0}</state_update>'
      + '<action_suggestions>["继续"]</action_suggestions>'
      + '<vn version="1"><narration>门开了。</narration></vn>';
    const { models, calls, prompts } = stageTestProvider(literalBlocks);
    const services = createServices(db, root, memoryCredentials(), testPluginDistribution(), models), events = new EventHub();
    const usecases = createUsecases({ services, transaction: bindTransaction(db), events });
    const stream = new AbortController();
    try {
      await usecases.initialize();
      const worldId = 'sr-world-xiaofanguan';
      const installed = services.worlds.require(worldId);
      const entries = (installed.lorebook as WorldCard['data']['lorebook'])?.entries ?? [];
      services.worlds.update(worldId, { lorebook: { entries: [
        ...entries, { id:'tower', title:'账本', load:{mode:'on_demand',description:'需要核账时读取'}, prompt:'月末核账。' },
      ] } });
      assert.equal(services.worlds.require(worldId).ui?.stage_main, undefined);
      assert.deepEqual(services.worlds.require(worldId).ui?.stage_slots?.map(item=>item.slot), ['header','sidebar']);
      const ref = services.credentials.referenceFor('test-model');
      await services.credentials.set(ref, 'test-only');
      services.models.create({
        id: 'test-model',
        providerId: 'test',
        modelId: 'story',
        name: 'Story',
        credentialRef: ref,
      });
      const app = createApp({ services, usecases, events });
      async function request(path: string, options: RequestInit = {}, onEvent?: (event: WireEvent) => void) {
        const response = await app.request('/api/' + path, {
          ...options,
          headers: { 'content-type': 'application/json', ...(onEvent && { accept: 'text/event-stream' }) },
        });
        let result;
        if (onEvent) {
          assert.match(response.headers.get('content-type') ?? '', /^text\/event-stream/);
          await readSessionEvents(response.body!, frame => {
            if (frame.event === 'result' || frame.event === 'error') result = frame.data;
            else onEvent(frame);
          });
        } else result = await response.json();
        assert.equal(result.success, true, JSON.stringify(result));
        return result.data;
      }
      const catalog = await request('v1/plugins/stage-components');
      assert.ok(Array.isArray(catalog.plugins));
      const { item, opening } = await request('v1/sessions', {
        method: 'POST',
        body: JSON.stringify({
          worldId,
          openingId: 'morning-service',
          userCharacterId: 'keeper',
          runtimeConfig: { agentId: 'narrative', apiModelConfigId: 'test-model' },
        }),
      });
      const detail = await request('v1/sessions/'+item.id+'?include=stage');
      const {item: worldDetail} = await request('v1/worlds/'+worldId);
      assert.deepEqual(detail.stage.world.ui, installed.ui);
      assert.deepEqual(worldDetail.ui, installed.ui);
      const sources = await request('v1/worlds/'+worldId+'/ui/component-sources');
      assert.equal(sources.contentKey,detail.stage.world.contentKey);
      assert.deepEqual(sources.items.map(entry=>entry.id), installed.ui?.components?.map(entry=>entry.id));
      assert.deepEqual(detail.stage.world.ui.stage_slots.map(entry=>[entry.slot,entry.component]),
        [['header','InnHeader'],['sidebar','InnLedger']]);
      const { item: configured } = await request('v1/sessions/' + item.id, {
        method: 'PATCH',
        body: JSON.stringify({
          runtimeConfig: { fontSize: 17 },
        }),
      });
      assert.ok(!Object.hasOwn(configured, "capabilities"));
      const stored = await request('v1/sessions/' + item.id);
      assert.equal(stored.item.runtimeConfig.agentId, 'narrative');
      assert.deepEqual(stored.item.runtimeConfig, configured.runtimeConfig);
      assert.equal(stored.item.runtimeConfig.openingId,'morning-service');
      const scopes = new ComponentScopes(worldId, stream.signal);
      const ops = sessionOperations(item.id, worldId, request, scopes);
      const runtime = new SessionRuntime(
        (method, data, signal, accepted, event) => ops.dispatch(method, data, signal ?? stream.signal, accepted, event),
      );
      const session=runtime.session();
      const response = await app.request('/api/v1/sessions/' + item.id + '/events', { signal: stream.signal });
      const reading = readSessionEvents(response.body!, (event) => runtime.accept(event));
      try {
        const calibrated = new Promise<void>((resolve) => {
          const off = runtime.watch(() => {
            if (runtime.status === 'idle') {
              off();
              resolve();
            }
          });
        });
        runtime.connection(true);
        await calibrated;
        assert.equal(runtime.latestRunId, opening.runId);
        const assertNoRunState = () => {
          assert.equal(db.prepare('SELECT count(*) AS n FROM run_data').get()?.n,0);
          assert.equal(db.prepare("SELECT count(*) AS n FROM pragma_table_info('runs') WHERE name='state'").get()?.n,0);
        };
        assertNoRunState();
        const tools: StageEvent<'run.tool'>['data']['tool'][] = [];
        runtime.events.subscribe(['run.tool'], event => tools.push(event.data.tool));
        const visible: string[] = [];
        const deltas: StageEvent<'run.delta'>[] = [];
        runtime.events.subscribe(['run.delta'], (event) => {
          const { delta } = event.data.messages[0];
          deltas.push(event);
          visible.push(delta.content ?? '');
        });
        function terminal() {
          return new Promise<StageEvent<'run.completed' | 'run.stopped'>>((resolve) => {
            const off = runtime.events.subscribe(['run.completed', 'run.stopped'], (e) => {
              off();
              resolve(e);
            });
          });
        }
        const end = terminal();
        await runtime.setDraft('保留草稿');
        let accepted: string|undefined;
        const receipt = await runtime.agent.run({input:'推门<%- user.id %>'},{onAccepted:id=>{accepted=id;}});
        assert.equal(receipt.runId,accepted);
        assert.equal(receipt.threadId,'main');
        assert.equal(receipt.status,'stopped');
        assert.ok(prompts[0].includes('推门<%- user.id %>'));
        const stopped = await end;
        assert.equal(stopped.event, 'run.stopped');
        const run = await session.runs.get(stopped.data.runId);
        assert.equal(run.id, receipt.runId);
        assert.equal(run.messages[0]?.content,'推门<%- user.id %>');
        assert.equal(run.threadId,'main');
        assert.equal(run.agentId,'narrative');
        assert.equal(run.status, 'stopped');
        assert.equal(run.stopReason, stopped.data.stop_reason);
        assert.equal(run.stopReason, 'output_limit_reached');
        assert.equal(run.messages.at(-1)?.status, 'partial');
        assert.equal(runtime.draft, '保留草稿');
        assertNoRunState();
        services.models.create({id:'second-model',name:'Second',providerId:'test', modelId:'second-story',credentialRef:ref});
        await request('v1/sessions/' + item.id, {method:'PATCH',
          body:JSON.stringify({runtimeConfig:{apiModelConfigId:'second-model'}})});
        const second = terminal();
        await runtime.agent.run({input:'翻开账本'});
        const completed = await second;
        assert.equal(completed.event, 'run.completed');
        const [current] = (await session.runs.query({ limit: 1 })).items;
        assert.notEqual(current.id, run.id);
        assert.deepEqual(await session.runs.get(run.id), run);
        assert.deepEqual(current.messages.map(m => m.role), ['user','assistant','assistant']);
        const thinkingEvents = deltas.filter(e => e.data.messages[0].delta.reasoning_content);
        assert.deepEqual(thinkingEvents.map(e => [e.data.messageId,e.data.offset,e.data.messages[0].delta]), [
          [current.messages[1].id,0,{content:'',reasoning_content:'查账'}],
          [current.messages[2].id,0,{content:'',reasoning_content:'翻页'}],
        ]);
        assert.deepEqual(current.messages.flatMap(m => m.role === 'assistant' ? [m.reasoning_content] : []), ['查账','翻页']);
        assert.ok(deltas.filter(e => e.data.runId === run.id).every(e => !Object.hasOwn(e.data.messages[0].delta,'reasoning_content')));
        assert.deepEqual(tools.map(tool => tool.status), ['running', 'success']);
        assert.deepEqual(current.tools, [tools[1]]);
        assert.equal(tools[0].assistantEntryId, current.messages[1].id);
        assert.equal(tools[0].toolCallId, tools[1].toolCallId);
        assert.deepEqual(completed.data.savedMessageIds, current.messages.map(m => m.id));
        assert.deepEqual(calls, ['story', 'second-story', 'second-story']);
        assertNoRunState();
        assert.equal(current.stopReason, null);
        assert.ok(visible.join('').includes(literalBlocks));
        assert.equal(current.messages.at(-1)?.content, '门后传来脚步声' + literalBlocks);
        assert.equal(current.messages.at(-1)?.status, 'complete');

        const pluginId = fixtureOfficialId;
        const plugin = catalog.plugins.find(p => p.packageId === pluginId);
        assert.ok(plugin);
        const components = ['Panel','InnHeader'];
        const scopesByComponent = scopes.bind({
          code:{Panel:plugin.items.find(entry=>entry.id==='Panel').component,InnHeader:sources.items.find(entry=>entry.id==='InnHeader').component},
          errors:{},
          pluginOwners:{Panel:pluginId},
          instances:{[pluginId]:plugin.instance},
        });
        const counts = () => db.prepare('SELECT (SELECT COUNT(*) FROM runs) AS runs, (SELECT COUNT(*) FROM entries) AS entries').get();
        const before = counts();
        const usage = services.threads.recordedUsage({sessionId:item.id,threadId:'main'});
        for (const [index,id] of components.entries()) {
          const {agent} = createBindings(
            (method,data,signal,accepted,event) => ops.dispatch(method,data,signal ?? stream.signal,accepted,event),
            scopesByComponent[id],
          );
          assert.equal(runtime.latestRunId,current.id);
          assert.equal(current.threadId,'main');
          const input = index ? '请预测下一句。' : '请给四条建议。';
          const phases: string[] = [];
          const result = await agent.execute({agentId:stored.item.runtimeConfig.agentId,input,threadId:'main'}, {
            onEvent(event) { phases.push(event.event); },
          });
          assert.ok(phases.includes('run.delta'));
          assert.ok(phases.includes('run.usage'));
          assert.equal(result.finishReason,'stop');
          assert.equal(result.text,index ? '我给客人倒杯茶。' : '["招呼客人","端菜","切葱","擦桌"]');
          const prompt = prompts.at(-1)!;
          assert.equal(prompt.split('<action_suggestions>').length-1,1);
          assert.ok(prompt.includes(JSON.stringify('The user plays "掌柜的" (characterId: keeper)').slice(1,-1)));
          assert.ok(prompt.includes(input));
          assert.deepEqual(counts(),before);
          assert.deepEqual(services.threads.recordedUsage({sessionId:item.id,threadId:'main'}),usage);
          assertNoRunState();
        }
        assert.equal(calls.length,5);
        assert.equal(runtime.latestRunId,current.id);
        assert.equal(runtime.draft,'保留草稿');
      } finally {
        runtime.close();
        stream.abort();
        await reading;
      }
    } finally {
      await usecases.runtime.shutdown();
      db.close();
      rmSync(root, { recursive: true, force: true });
    }
  }
);

test('the documented harbor card runs with the builtin preset in a fresh workspace', async () => {
  const db = openDatabase(':memory:');
  const root = mkdtempSync(join(tmpdir(), 'sr-harbor-'));
  const {models, calls, prompts} = stageTestProvider('', 'watch-log');
  const services = createServices(db, root, memoryCredentials(), undefined, models);
  const events = new EventHub();
  const usecases = createUsecases({ services, events, transaction: bindTransaction(db) });
  try {
    services.settings.ensure({defaultApiModelConfigId:null});
    const world = await createImportWorld(services)({
      format:'json',bytes:readFileSync(new URL('../docs/world-card.json',import.meta.url)),
    });
    const ref = services.credentials.referenceFor('harbor-test');
    await services.credentials.set(ref,'test-only');
    services.models.create({ id:'harbor-test', name:'Harbor', providerId:'test', modelId:'story', credentialRef:ref });
    const {item,opening} = usecases.createSession({
      worldId:world.id,openingId:'arrival',userCharacterId:'traveler',runtimeConfig:{apiModelConfigId:'harbor-test'},
    });
    assert.equal(item.runtimeConfig.agentId,'narrative');
    assert.equal(opening.threadId,'main');
    assert.equal(opening.message.content,'海风吹过码头，旅人来到了雾港。');
    const input='我向守灯人出示旧信。';
    const preview=await usecases.previewPreset(services.agents.require('narrative'),item.id,input,new AbortController().signal);
    assert.deepEqual(preview.groups.map(g=>g.name),['instructions','summary','history','materials','input']);
    assert.match(JSON.stringify(preview.groups[0]),/每晚六点点灯/);
    assert.match(JSON.stringify(preview.groups[3]),/缺了角的灯塔印/);
    assert.ok(!JSON.stringify(preview).includes('老林'));
    assert.equal(calls.length,0);
    const main={sessionId:item.id,threadId:'main'};
    const chat={...main,threadId:'harbor-keeper'};
    services.threads.create(chat);
    async function turn(target:typeof main,text:string) {
      const result=new Promise<string>(resolve=>{
        const off=events.subscribe(item.id,event=>{
          if(event.data.threadId===target.threadId && (event.event==='run.completed'||event.event==='run.stopped')){
            off();
            resolve(String(event.data.runId));
          }
        });
      });
      const receipt=await usecases.runtime.start({input:text},target);
      assert.equal(await result,receipt.runId);
      return services.threads.getRun(target,receipt.runId);
    }
    await turn(main,input);
    assert.ok(prompts[0].includes('缺了角的灯塔印'));
    assert.ok(prompts[0].indexOf('缺了角的灯塔印') < prompts[0].indexOf(input));
    const reply=await turn(chat,'核对昨夜的值班记录。');
    assert.equal(reply.status,'completed');
    assert.deepEqual(reply.tools.map(tool=>tool.status),['success']);
    assert.ok(!prompts[1].includes(opening.message.content));
    assert.ok(!prompts[1].includes('缺了角的灯塔印'));
    assert.ok(prompts[2].includes('老林'));
    const changes=()=>db.prepare('SELECT total_changes() as n').get()?.n;
    const before=changes();
    await usecases.runtime.execute({...main,agentId:'narrative',input:'给我一个行动建议。'});
    assert.ok(prompts[3].includes(input));
    assert.ok(!prompts[3].includes('老林'));
    await usecases.runtime.complete({sessionId:item.id,messages:[{role:'user',content:'<%- user.name %>'}]});
    assert.ok(prompts[4].includes('<%- user.name %>'));
    assert.ok(!prompts[4].includes('雾港'));
    assert.equal(changes(),before);
    assert.equal(calls.length,5);
  } finally {
    await usecases.runtime.shutdown();
    db.close();
    rmSync(root,{recursive:true,force:true});
  }
});
