import { replayAssistant } from '../../../shared/transcript.js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createModels, fauxProvider, fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-ai';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createServices } from '../../../app/services.js';
import { createUsecases } from '../../../app/usecases.js';
import { createApp } from '../../../app/create-app.js';
import { EventHub, type SessionEvent } from '../../../infrastructure/events/event-hub.js';
import { bindTransaction } from '../../../infrastructure/database/transaction.js';
import { openDatabase } from '../../../infrastructure/database/connection.js';
import { narrativeAgent, promptNode, worldPublication } from '../../../testing/fixtures.js';
import { memoryCredentials } from '../../../testing/credentials.js';
import { fixtureOfficialId, testPluginDistribution } from '../../../testing/plugin-distribution.js';

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'sr-agent-'));
  const db = openDatabase(':memory:');
  const faux = fauxProvider({ tokenSize: { min: 1, max: 1 } });
  const registry = createModels();
  registry.setProvider(faux.provider);
  const services = createServices(db, dir, memoryCredentials(), testPluginDistribution(), registry);
  await services.plugins.initialize();
  const model = faux.getModel();
  for (const id of ['default', 'override']) {
    const credentialRef = services.credentials.referenceFor(id);
    services.models.create({ id, name: id, providerId: model.provider, modelId: model.id, credentialRef });
    await services.credentials.set(credentialRef, 'fixture');
  }
  const story = narrativeAgent();
  promptNode(story.nodes, 'main').content = 'Reader <%- user.name %>';
  services.agents.register(story);
  services.agents.register({
    ...story,
    id: 'suggest',
    tools: [],
    contextProviders: [],
    nodes: [
      { id: 'history', type: 'context' },
      { id: 'input', type: 'input' },
    ],
  });
  services.worlds.create({
    id: 'world',
    name: 'World',
    ui: { components: [{ id: 'Panel', path: 'sr-asset://components/Panel.tsx' }] },
    specVersion: '0.8',
    publication: worldPublication(),
    characters: [{ id: 'p', name: 'Player', user_selectable: true }],
    openings: [{ id: 'start', name: 'Start', content: 'Opening' }],
  });
  services.sessions.create({
    id: 's',
    worldId: 'world',
    userCharacterId: 'p',
    runtimeConfig: { apiModelConfigId: 'default', agentId: 'story' },
  });
  services.sessions.createOpening('s', 'opening', {
    id: 'opening-entry',
    parentId: null,
    timestamp: 1,
    payload: { message: replayAssistant('There is a locked door.', 1) },
  });
  const hub = new EventHub(),
    events: SessionEvent[] = [];
  hub.subscribe('s', (event) => events.push(event));
  const usecases = createUsecases({ services, events: hub, transaction: bindTransaction(db) });
  const app = createApp({ services, events: hub, usecases });
  const binding = {
    kind: 'plugin',
    packageId: fixtureOfficialId,
    componentId: 'Panel',
    instance: services.plugins.requireStagePlugin(fixtureOfficialId).instance,
  };
  const request = (overrides: object = {}, signal?: AbortSignal) =>
    app.request('/api/v1/agent/execute', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify({
        sessionId: 's',
        binding,
        agentId: 'suggest',
        context: services.threads.getContext('s'),
        input: 'Suggest a move.',
        options: { maxOutputTokens: 64 },
        ...overrides,
      }),
    });
  return {
    app,
    db,
    usecases,
    services,
    events,
    hub,
    faux,
    request,
    binding,
    submit: (text: string) => usecases.runtime.submit('s', text),
    close: async () => {
      await app.shutdown();
      db.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

let fixture: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  fixture = await setup();
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await fixture.close();
});

it('rejects invalid bindings/options before admission and stops unsolicited tool calls without a second request', async () => {
  const { request, binding, faux, events } = fixture;
  for (const invalid of [
    { ...binding, instance: 'expired' },
    { ...binding, componentId: 'missing' },
  ]) {
    const response = await request({ binding: invalid });
    expect(response.status).toBe(409);
    expect((await response.json()).errorCode).toBe('STAGE_PLUGIN_UNAVAILABLE');
  }
  expect((await request({ modelConfigId: 'removed' })).ok).toBe(false);
  expect((await request({ tools: [] })).ok).toBe(false);
  expect(events).toEqual([]);
  faux.setResponses([fauxAssistantMessage(fauxToolCall('read_materials', {}), { stopReason: 'toolUse' })]);
  expect((await (await request()).json()).errorCode).toBe('MODEL_OUTPUT_INVALID');
  expect(faux.state.callCount).toBe(1);
  expect(events).toEqual([]);
});

it('keeps concurrent invocations and their selected connections independent', async () => {
  const { services, request, faux, events } = fixture;
  let markStarted!: () => void, release!: () => void;
  const started = new Promise<void>((resolve) => {
    markStarted = resolve;
  });
  const paused = new Promise<void>((resolve) => {
    release = resolve;
  });
  faux.setResponses([
    async () => {
      markStarted();
      await paused;
      return fauxAssistantMessage('one');
    },
    fauxAssistantMessage('two'),
  ]);
  const first = request();
  try {
    await started;
    services.sessions.update('s', { runtimeConfig: { apiModelConfigId: 'override' } });
    const second = await (await request()).json();
    expect(second.data).toMatchObject({ text: 'two', finishReason: 'stop' });
    release();
    const original = await (await first).json();
    expect(original.data).toMatchObject({ text: 'one', finishReason: 'stop' });
    expect(events).toEqual([]);
  } finally {
    release();
    await first;
  }
});

it('reports provider overflow without retries or changes to history', async () => {
  const { request, faux, services, events } = fixture;
  const history = services.threads.getHistory('s');
  faux.setResponses([fauxAssistantMessage('', { stopReason: 'error', errorMessage: 'context_length_exceeded' })]);
  expect((await (await request()).json()).errorCode).toBe('PROVIDER_CONTEXT_WINDOW_EXCEEDED');
  expect(faux.state.callCount).toBe(1);
  expect(services.threads.getHistory('s')).toEqual(history);
  expect(events).toEqual([]);
});

it('keeps model results intact with debug disabled or a failing terminal', async () => {
  const output = vi.spyOn(console, 'info').mockImplementation(() => {
    throw Error('terminal unavailable');
  });
  vi.stubEnv('SERVER_DEBUG', 'false');
  fixture.faux.setResponses([fauxAssistantMessage('one'), fauxAssistantMessage('two')]);
  expect((await (await fixture.request()).json()).data.text).toBe('one');
  expect(output).not.toHaveBeenCalled();
  vi.stubEnv('SERVER_DEBUG', 'true');
  expect((await (await fixture.request()).json()).data.text).toBe('two');
  expect(output).toHaveBeenCalled();
});

async function post(path: string, body: object, stream = false) {
  return fixture.app.request('/api/v1/' + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: stream ? 'text/event-stream' : 'application/json' },
    body: JSON.stringify(body),
  });
}
async function frames(response: Response) {
  expect(response.headers.get('content-type')).toContain('text/event-stream');
  return (await response.text())
    .trim()
    .split('\n\n')
    .map((frame) => {
      const [name, data] = frame.split('\n');
      return { event: name!.slice(7), data: JSON.parse(data!.slice(6)) };
    });
}
const plain = { agentId: 'suggest', modelConfigId: 'default', input: 'suggest' };

it('uses the same live stream for all three paths, replays a pinned tool exchange once and never advances the source', async () => {
  const { services, db, faux, events } = fixture;
  services.worlds.update('world', {
    lorebook: {
      entries: [
        { id: 'menu', title: 'Menu', prompt: 'Beef noodles', load: { mode: 'on_demand', description: 'Daily menu' } },
        { id: 'door', title: 'Door', prompt: 'A map hangs here.', load: { mode: 'on_mention', keywords: ['door'] } },
        { id: 'guide', title: 'Guide', prompt: 'compass', load: { mode: 'on_mention', keywords: ['bridge'] } },
      ],
    },
  });
  const supplied: string[] = [];
  faux.setResponses([
    fauxAssistantMessage(fauxToolCall('read_materials', { ids: ['menu'] }, { id: 'menu-call' }), {
      stopReason: 'toolUse',
    }),
    fauxAssistantMessage('Try the noodles.'),
    fauxAssistantMessage('Next chapter.'),
    ...[1, 2].map(() => (ctx: { messages: unknown[] }) => {
      supplied.push(JSON.stringify(ctx.messages));
      return fauxAssistantMessage('Look up.');
    }),
  ]);
  const first = await frames(await post('threads/s/runs', { input: 'Examine the door.' }, true));
  expect(first[0]?.event).toBe('accepted');
  expect(first.filter((e) => e.event === 'run.tool').map((e) => e.data.tool.status)).toEqual(['running', 'success']);
  expect(first.at(-1)?.data.data.status).toBe('completed');
  const context = (await (await fixture.app.request('/api/v1/threads/s/context')).json()).data;
  expect(context).toEqual({ threadId: 's', runId: first[0]?.data.runId });
  const check = () => db.prepare('SELECT * FROM runs WHERE thread_id=? ORDER BY seq').all('s');
  expect(check()[1]!.context_checkpoint_json).not.toContain('A map hangs here.');
  expect(check()[1]!.context_checkpoint_json).not.toContain('Examine the door.');
  await frames(await post('threads/s/runs', { input: 'Continue' }, true));
  const before = {
    runs: check(),
    entries: services.threads.getHistory('s'),
    usage: services.threads.recordedUsage('s'),
    events: events.length,
  };
  const body = { ...plain, input: 'Find the bridge.', context, binding: fixture.binding, sessionId: 's' };
  const changes = () => db.prepare('select total_changes() n').get()!.n;
  const written = changes();
  const temp = await frames(await post('agent/execute', body, true));
  expect(changes()).toBe(written);
  expect(temp.at(-1)).toMatchObject({ event: 'result', data: { data: { text: 'Look up.' } } });
  const solo = await frames(await post('runs', body, true));
  for (const stream of [first, temp, solo]) {
    expect(stream.some((e) => e.event === 'run.delta' && e.data.status === 'streaming')).toBe(true);
    expect(stream.at(-2)?.event).toBe('run.usage');
    expect(stream.at(-1)?.event).toBe('result');
    expect(stream.at(-1)?.data.data.usage.totalTokens).toBeGreaterThan(0);
  }
  expect(supplied).toHaveLength(2);
  for (const row of supplied) {
    for (const needle of [
      'Examine the door.',
      'A map hangs here.',
      'Try the noodles.',
      'Find the bridge.',
      'Beef noodles',
      'Reader Player',
    ])
      expect(row.split(needle)).toHaveLength(2);
    expect(row).not.toMatch(/Next chapter|compass|toolsAdded/);
    expect(JSON.parse(row).filter((m: { role: string }) => m.role === 'toolResult')).toHaveLength(1);
  }
  expect({
    runs: check(),
    entries: services.threads.getHistory('s'),
    usage: services.threads.recordedUsage('s'),
    events: events.length,
  }).toEqual(before);
  const runId = solo[0]!.data.runId;
  expect(db.prepare('SELECT id,thread_id FROM runs WHERE thread_id IS NULL').all()).toEqual([
    { id: runId, thread_id: null },
  ]);
  expect(db.prepare('SELECT role FROM entries WHERE run_id=? ORDER BY seq').all(runId)).toEqual([
    { role: 'user' },
    { role: 'assistant' },
  ]);
  expect(db.prepare('SELECT * FROM run_data').all()).toEqual([]);
  expect(faux.state.callCount).toBe(5);
  expect(events.some((e) => e.event.includes('state_update'))).toBe(false);
  expect((await fixture.app.request('/api/v1/threads/s/usage')).status).toBe(200);
  services.sessions.delete('s');
  expect((await fixture.app.request('/api/v1/runs/' + runId)).status).toBe(200);
  expect((await post('agent/execute', { ...plain, context })).ok).toBe(false);
});

it('isolates three namespaces including null, conflict, deletion and cascading cleanup', async () => {
  const { services, db, binding } = fixture;
  const source = { sessionId: 's', binding, key: 'value' };
  const world = { ...source, binding: { kind: 'world', worldId: 'world', componentId: 'Panel' } };
  const call = async (action: string, body: object) => (await post('runs/opening/data/' + action, body)).json();
  expect((await call('get', source)).data).toBeNull();
  expect((await call('set', { ...source, value: null })).data).toEqual({ key: 'value', value: null, version: 1 });
  expect((await call('set', { ...world, value: false })).data.value).toBe(false);
  services.threads.changeData('opening', 'platform:sr', 'value', 42);
  expect((await call('get', source)).data.value).toBeNull();
  expect((await call('set', { ...source, value: 1, version: 1 })).data.version).toBe(2);
  expect((await call('delete', { ...source, version: 1 })).errorCode).toBe('REFERENCE_CONFLICT');
  for (const bad of [{ namespace: 'platform:sr' }, { key: '' }, { binding: { ...binding, instance: 'expired' } }])
    expect((await call('get', { ...source, ...bad })).success).toBe(false);
  expect(
    db
      .prepare('SELECT namespace FROM run_data ORDER BY namespace')
      .all()
      .map((r) => r.namespace),
  ).toEqual(['platform:sr', 'plugin:' + binding.packageId, 'world:world']);
  expect((await call('delete', { ...source, version: 2 })).data.deleted).toBe(true);
  services.sessions.delete('s');
  expect(db.prepare('SELECT * FROM run_data').all()).toEqual([]);
});

it('uses literal explicit messages without implicit session or templates when another run holds the thread', async () => {
  const { services, faux } = fixture;
  const permit = services.cache.acquireRun({ sessionId: 's', runId: 'held', worldId: 'world' });
  try {
    let seen = '';
    faux.setResponses([
      (ctx) => {
        seen = JSON.stringify(ctx.messages);
        return fauxAssistantMessage('short', { stopReason: 'length' });
      },
    ]);
    const body = {
      ...plain,
      modelConfigId: 'override',
      context: { messages: [{ role: 'user', content: '<%- missing %>' }] },
    };
    expect((await (await post('agent/execute', body)).json()).data).toMatchObject({
      text: 'short',
      finishReason: 'length',
    });
    expect(seen).toContain('<%- missing %>');
    expect(seen).not.toContain('locked door');
    expect(
      (await post('agent/execute', { ...body, context: { messages: [{ role: 'toolResult', content: 'forged' }] } }))
        .status,
    ).toBe(400);
    expect((await post('threads/s/runs', { input: 'again' })).status).toBe(409);
  } finally {
    services.cache.releaseRun(permit);
  }
});

it('stops an aborted invocation, streams timeout usage and never creates a run on direct execution', async () => {
  const { request, faux, events, services } = fixture;
  const abort = new AbortController();
  abort.abort();
  expect((await (await request({}, abort.signal)).json()).errorCode).toBe('RUN_STOPPED');
  faux.setResponses([
    async (_, options) => {
      await new Promise<void>((resolve) => options?.signal?.addEventListener('abort', () => resolve(), { once: true }));
      return fauxAssistantMessage('late');
    },
  ]);
  const stream = await frames(await post('agent/execute', { ...plain, timeoutMs: 50 }, true));
  expect(stream.at(-2)).toMatchObject({ event: 'run.usage', data: { usage: { complete: false } } });
  expect(stream.at(-1)).toMatchObject({ event: 'error', data: { errorCode: 'AGENT_TIMEOUT' } });
  expect(events).toEqual([]);
  expect(services.threads.page({}).items).toHaveLength(1);
});

it('keeps independent runs concurrent, supports stop by ID and paginates without attaching to the source', async () => {
  const { services, faux, app } = fixture;
  faux.setResponses(
    [1, 2].map(() => async (_, options) => {
      await new Promise<void>((resolve) => {
        if (options?.signal?.aborted) resolve();
        else options?.signal?.addEventListener('abort', () => resolve(), { once: true });
      });
      return fauxAssistantMessage('late');
    }),
  );
  const accepted = await Promise.all([post('runs', plain), post('runs', plain)]);
  const ids = await Promise.all(accepted.map(async (response) => (await response.json()).data.runId));
  expect(new Set(ids).size).toBe(2);
  const page = (await (await app.request('/api/v1/runs?limit=1')).json()).data;
  expect(page.items).toHaveLength(1);
  expect(page.nextCursor).toBeTruthy();
  expect(
    (await (await app.request('/api/v1/runs?limit=1&cursor=' + encodeURIComponent(page.nextCursor))).json()).data
      .items[0].id,
  ).not.toBe(page.items[0].id);
  for (const id of ids) expect((await post('runs/' + id + '/stop', {})).status).toBe(200);
  await fixture.usecases.runtime.shutdown();
  for (const id of ids)
    expect(services.threads.getRun(services.threads.locate(id).scopeId, id)).toMatchObject({
      status: 'stopped',
      threadId: null,
    });
  expect(services.threads.recordedUsage('s').totalTokens).toBe(0);
});

it('rejects retired entry points and keeps both state and defaults out of the run schema', async () => {
  for (const path of ['capabilities/agent', 'sessions/s/narrative/runs', 'presets'])
    expect((await post(path, {})).ok).toBe(false);
  const { db } = fixture;
  const cols = db
    .prepare('pragma table_info(runs)')
    .all()
    .map((row) => row.name);
  expect(cols).not.toContain('state');
  expect(cols).not.toContain('metrics_json');
  expect(cols).toContain('usage');
  expect(
    db.prepare("SELECT name FROM sqlite_schema WHERE name IN ('model_requests','run_submissions','presets')").all(),
  ).toEqual([]);
});

it('runs unbound threads concurrently, holds stopping slots and saves no rejected window', async () => {
  const { services, faux, app } = fixture;
  for (const id of ['alpha', 'beta']) services.threads.create(id);
  const releases: Array<() => void> = [];
  faux.setResponses(
    ['a', 'b'].map((answer) => async () => {
      await new Promise<void>((resolve) => releases.push(resolve));
      return fauxAssistantMessage(answer);
    }),
  );
  const receipts = await Promise.all(
    ['alpha', 'beta'].map(async (id) => (await (await post('threads/' + id + '/runs', plain)).json()).data),
  );
  await vi.waitFor(() => expect(releases.length).toBe(2));
  try {
    expect((await post('threads/alpha/runs', plain)).status).toBe(409);
    expect((await post('runs/' + receipts[0].runId + '/stop', {})).status).toBe(200);
    expect(services.threads.getRun('alpha', receipts[0].runId).status).toBe('stopping');
    expect((await post('threads/alpha/runs', plain)).status).toBe(409);
  } finally {
    for (const release of releases) release();
  }
  await vi.waitFor(() => expect(services.cache.hasActiveRun('beta')).toBe(false));
  expect((await app.request('/api/v1/threads/beta/context')).status).toBe(200);
  expect((await app.request('/api/v1/threads/alpha/context')).status).toBe(404);
  faux.setResponses([fauxAssistantMessage('', { stopReason: 'error', errorMessage: 'context_length_exceeded' })]);
  const stream = await frames(await post('threads/beta/runs', plain, true));
  const rejected = stream[0]?.data.runId;
  expect(stream.at(-1)?.data.data.status).toBe('stopped');
  expect(
    fixture.db
      .prepare("SELECT json_extract(context_checkpoint_json,'$.window') AS w FROM runs WHERE id=?")
      .get(rejected)?.w,
  ).toBeNull();
  expect(services.threads.getContext('beta').runId).toBe(receipts[1].runId);
});

it('keeps reads bounded to the page and the two aggregate columns', () => {
  const { db, services } = fixture;
  const prepare = vi.spyOn(db, 'prepare');
  const sql = () => prepare.mock.calls.map(([statement]) => statement);
  services.threads.listRuns('s', { limit: 1 });
  expect(sql().filter((row) => row.includes('FROM entries'))).toHaveLength(1);
  prepare.mockClear();
  services.threads.listRuns('s', { beforeSeq: 1 });
  expect(sql().filter((row) => row.includes('FROM entries'))).toHaveLength(0);
  prepare.mockClear();
  expect(services.threads.recordedUsage('s').totalTokens).toBe(0);
  expect(sql()).toEqual(['SELECT usage FROM threads WHERE id=?']);
});

it.each(['runs', 'threads/s/runs'])('cancels stored execution on a disconnected %s stream', async (path) => {
  const { services, faux } = fixture;
  faux.setResponses([
    async (_, options) => {
      await new Promise<void>((resolve) => {
        if (options?.signal?.aborted) resolve();
        else options?.signal?.addEventListener('abort', () => resolve(), { once: true });
      });
      return fauxAssistantMessage('late');
    },
  ]);
  const response = await post(path, plain, true);
  const reader = response.body!.getReader();
  const receipt = new TextDecoder().decode((await reader.read()).value);
  expect(receipt).toContain('event: accepted');
  const id = JSON.parse(receipt.split('data: ')[1]!).runId;
  await vi.waitFor(() => expect(faux.state.callCount).toBe(1));
  await reader.cancel();
  await vi.waitFor(() =>
    expect(services.threads.getRun(services.threads.locate(id).scopeId, id)).toMatchObject({
      status: 'stopped',
      stopReason: 'cancelled',
    }),
  );
});
