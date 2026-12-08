import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../apps/server/src/app/create-app.ts';
import { createServices } from '../apps/server/src/app/services.ts';
import { createUsecases } from '../apps/server/src/app/usecases.ts';
import { openDatabase } from '../apps/server/src/infrastructure/database/connection.ts';
import { bindTransaction } from '../apps/server/src/infrastructure/database/transaction.ts';
import { EventHub } from '../apps/server/src/infrastructure/events/event-hub.ts';
import { memoryCredentials } from '../apps/server/src/testing/credentials.ts';
import { narrativePreset } from '../apps/server/src/testing/fixtures.ts';
import { sessionOperations } from '../apps/web/src/stage-host/commands.ts';
import { readSessionEvents } from '../apps/web/src/transport/session-events.ts';
import type { ModelInfo } from '../apps/server/src/infrastructure/model/client.ts';
import type { StageEvent } from '../packages/sr-sdk/src/stage-contract.ts';
import { SessionRuntime } from '../packages/sr-sdk/src/stage/runtime.ts';

test(
  'installed official world, session SDK, bound routes and SSE share committed execution identities',
  { timeout: 15000 },
  async () => {
    const db = openDatabase(':memory:'),
      root = mkdtempSync(join(tmpdir(), 'sr-launch-session-'));
    const services = createServices(db, root, memoryCredentials()),
      events = new EventHub();
    const model: ModelInfo = {
      providerId: 'test',
      modelId: 'story',
      name: 'Story',
      api: 'openai-completions',
      contextWindow: 64000,
      maxTokens: 8192,
      input: ['text'],
      reasoning: false,
      thinkingLevels: ['off'],
      thinkingLevelMap: null,
      promptCache: null,
      supportsMidConversationSystemMessages: false,
    };
    const literalBlocks = '<state_update>{"path":"收支账","value":0}</state_update>'
      + '<action_suggestions>["继续"]</action_suggestions>'
      + '<vn version="1"><narration>门开了。</narration></vn>';
    let attempt = 0;
    const usecases = createUsecases({
      services,
      transaction: bindTransaction(db),
      events,
      modelClient: {
        resolve: () => model,
        assertMessageOrder: () => {},
        async *stream() {
          attempt++;
          yield { type: 'request_started' };
          yield { type: 'delta', delta: { content: '门', reasoning_content: '脚步声' } };
          if (attempt > 1) yield { type: 'delta', delta: { content: literalBlocks } };
          yield {
            type: 'done',
            finishReason: attempt === 1 ? 'length' : 'stop',
            usage: null,
            snapshot: {
              role: 'assistant',
              content: '门后传来脚步声' + (attempt === 1 ? '' : literalBlocks),
              reasoning_content: '脚步声',
              tool_calls: [],
            },
          };
        },
      },
    });
    const stream = new AbortController();
    try {
      await usecases.initialize();
      const worldId = 'sr-world-xiaofanguan';
      assert.equal(services.worlds.require(worldId).stageComponent, null);
      assert.deepEqual(services.worlds.require(worldId).stageExtensions?.map(item=>item.slot), ['header','sidebar']);
      services.presets.create({ ...narrativePreset(), id: 'test-preset' });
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
      async function request(path: string, options: RequestInit = {}) {
        const response = await app.request('/api/' + path, {
          ...options,
          headers: { 'content-type': 'application/json' },
        });
        const result = await response.json();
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
          runtimeConfig: { narrativePresetId: 'test-preset', apiModelConfigId: 'test-model' },
        }),
      });
      const detail = await request('v1/sessions/'+item.id+'/narrative/stage');
      assert.deepEqual(detail.world.stageExtensions.map(entry=>[entry.slot,entry.component]),
        [['header','InnHeader'],['sidebar','InnLedger']]);
      const { item: configured } = await request('v1/sessions/' + item.id, {
        method: 'PATCH',
        body: JSON.stringify({
          runtimeConfig: { fontSize: 17 },
        }),
      });
      assert.ok(!Object.hasOwn(configured, "capabilities"));
      const stored = await request('v1/sessions/' + item.id);
      assert.deepEqual(stored.item.runtimeConfig, configured.runtimeConfig);
      const ops = sessionOperations(item.id, worldId, request);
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
        assert.equal(runtime.tip, opening.message.id);
        const openingBalance = await runtime.state.query({ scope: 'run' }, ['收支账']);
        assert.equal(typeof openingBalance[0].value, 'number');
        const observed: string[] = [];
        const visible: string[] = [];
        runtime.events.subscribe(['run.delta'], (event) => {
          const { delta } = event.data.messages[0];
          observed.push(delta.reasoning_content ?? '');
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
        await runtime.send('推门');
        const stopped = await end;
        assert.equal(stopped.event, 'run.stopped');
        const run = await runtime.runs.get(stopped.data.runId);
        assert.equal(run.status, 'stopped');
        assert.equal(run.stopReason, stopped.data.stop_reason);
        assert.equal(run.stopReason, 'output_limit_reached');
        assert.equal(run.messages.at(-1)?.status, 'partial');
        assert.ok(observed.includes('脚步声'));
        assert.equal(runtime.draft, '保留草稿');
        const historical = { scope: 'run' as const, runId: opening.runId };
        const balance = Number(openingBalance[0].value) + 1;
        assert.equal((await runtime.state.update(historical, [{ path: '收支账', value: balance }]))[0].success, true);
        assert.deepEqual(await runtime.state.query({ scope: 'run' }, ['收支账']), openingBalance);
        const second = terminal();
        await runtime.regenerate();
        const completed = await second;
        assert.equal(completed.event, 'run.completed');
        const [current] = (await runtime.runs.query({ limit: 1 })).items;
        assert.equal(current.id, run.id);
        assert.notEqual(current.assistantEntryId, run.assistantEntryId);
        assert.deepEqual(await runtime.runs.get(run.id), current);
        assert.deepEqual(await runtime.state.query({ scope: 'run' }, ['收支账']), [{ path: '收支账', value: balance }]);
        assert.equal(current.stopReason, null);
        assert.ok(visible.includes(literalBlocks));
        assert.equal(current.messages.at(-1)?.content, '门后传来脚步声' + literalBlocks);
        assert.equal(current.messages.at(-1)?.status, 'complete');
      } finally {
        runtime.close();
        stream.abort();
        await reading;
      }
    } finally {
      await usecases.narrative.shutdown();
      db.close();
      rmSync(root, { recursive: true, force: true });
    }
  }
);
