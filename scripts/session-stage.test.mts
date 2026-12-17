import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../apps/server/src/app/create-app.ts';
import { createServices } from '../apps/server/src/app/services.ts';
import { createUsecases } from '../apps/server/src/app/usecases.ts';
import type { WorldCard } from '../apps/server/src/domains/worlds/index.ts';
import { openDatabase } from '../apps/server/src/infrastructure/database/connection.ts';
import { bindTransaction } from '../apps/server/src/infrastructure/database/transaction.ts';
import { EventHub } from '../apps/server/src/infrastructure/events/event-hub.ts';
import { memoryCredentials } from '../apps/server/src/testing/credentials.ts';
import { ComponentScopes } from '../apps/web/src/stage-host/component-scopes.ts';
import { createCapabilities } from '../packages/sr-sdk/src/stage/capabilities.ts';
import { sessionOperations } from '../apps/web/src/stage-host/commands.ts';
import { readSessionEvents } from '../apps/web/src/transport/session-events.ts';
import { stageTestProvider } from '../apps/server/src/module/agent/testing/stage-provider.ts';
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
    const services = createServices(db, root, memoryCredentials(), undefined, models), events = new EventHub();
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
        (method, data, signal) => ops.dispatch(method, data, signal ?? stream.signal),
      );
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
        const receipt = await runtime.send('推门<%- user.id %>');
        assert.equal(receipt.userMessage.content, '推门keeper');
        const stopped = await end;
        assert.equal(stopped.event, 'run.stopped');
        const run = await runtime.runs.get(stopped.data.runId);
        assert.equal(run.id, receipt.runId);
        assert.deepEqual(run.messages[0], receipt.userMessage);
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
        await runtime.send('翻开账本');
        const completed = await second;
        assert.equal(completed.event, 'run.completed');
        const [current] = (await runtime.runs.query({ limit: 1 })).items;
        assert.notEqual(current.id, run.id);
        assert.deepEqual(await runtime.runs.get(run.id), run);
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

        const pluginId = 'sillyrealms/action-suggestions';
        const plugin = catalog.plugins.find(p => p.packageId === pluginId);
        assert.ok(plugin);
        const components = ['ActionSuggestions', 'ComposerPredictions'];
        const scopesByComponent = scopes.bind({
          code:Object.fromEntries(components.map(id => [id, plugin.items.find(entry => entry.id === id).component])),
          errors:{},
          pluginOwners:Object.fromEntries(components.map(id => [id,pluginId])),
          instances:{[pluginId]:plugin.instance},
        });
        const counts = () => db.prepare('SELECT (SELECT COUNT(*) FROM runs) AS runs, (SELECT COUNT(*) FROM entries) AS entries').get();
        const before = counts();
        const usage = services.threads.recordedUsage(item.id);
        for (const [index,id] of components.entries()) {
          const capabilities = createCapabilities(
            (method,data,signal,accepted,event) => ops.dispatch(method,data,signal ?? stream.signal,accepted,event),
            scopesByComponent[id],
          );
          const context = await capabilities.thread.getContext();
          assert.deepEqual(context, {threadId:item.id,runId:current.id});
          const input = index ? '请预测下一句。' : '请给四条建议。';
          const phases: string[] = [];
          const result = await capabilities.agent.execute({agentId:'action-suggestions',input,context}, {
            onEvent(event) { phases.push(event.event); },
          });
          assert.ok(phases.includes('run.delta'));
          assert.ok(phases.includes('run.usage'));
          assert.equal(result.finishReason,'stop');
          assert.equal(result.text,index ? '我给客人倒杯茶。' : '["招呼客人","端菜","切葱","擦桌"]');
          const prompt = prompts.at(-1)!;
          assert.equal(prompt.split('<action_suggestions>').length-1,1);
          assert.ok(prompt.includes('The player character is 掌柜的.'));
          assert.ok(prompt.includes(input));
          assert.deepEqual(counts(),before);
          assert.deepEqual(services.threads.recordedUsage(item.id),usage);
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
