import { replayAssistant } from '../../../shared/transcript.js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  getCurrentTools,
  createModels,
  fauxProvider,
  fauxAssistantMessage,
  fauxToolCall,
  type TranscriptContext,
} from '@earendil-works/pi-ai';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createServices } from '../../../app/services.js';
import { createUsecases } from '../../../app/usecases.js';
import { createApp } from '../../../app/create-app.js';
import { EventHub, type SessionEvent } from '../../../infrastructure/events/event-hub.js';
import { bindTransaction } from '../../../infrastructure/database/transaction.js';
import { openDatabase } from '../../../infrastructure/database/connection.js';
import { narrativeAgent, instruction, worldPublication } from '../../../testing/fixtures.js';
import { memoryCredentials } from '../../../testing/credentials.js';
import { fixtureOfficialId, testPluginDistribution } from '../../../testing/plugin-distribution.js';

const main = { sessionId: 's', threadId: 'main' };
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
  instruction(story.instructions, 'main').content = 'Reader <%- user.name %>';
  services.agents.register(story);
  services.agents.register({
    ...story,
    id: 'suggest',
    tools: [],
    instructions: [],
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
    submit: (input: string) => usecases.runtime.start({ input }, main),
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
  const history = services.threads.getHistory({ sessionId: 's', threadId: 'main' });
  faux.setResponses([fauxAssistantMessage('', { stopReason: 'error', errorMessage: 'context_length_exceeded' })]);
  expect((await (await request()).json()).errorCode).toBe('PROVIDER_CONTEXT_WINDOW_EXCEEDED');
  expect(faux.state.callCount).toBe(1);
  expect(services.threads.getHistory({ sessionId: 's', threadId: 'main' })).toEqual(history);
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

it('uses the same live stream for all three paths, restores the current tool exchange once and never advances the source', async () => {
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
  const supplied: TranscriptContext['messages'][] = [];
  const capture = (reply: string) => (ctx: TranscriptContext) => {
    supplied.push(ctx.messages.slice());
    return fauxAssistantMessage(reply);
  };
  faux.setResponses([
    fauxAssistantMessage(fauxToolCall('read_materials', { ids: ['menu'] }, { id: 'menu-call' }), {
      stopReason: 'toolUse',
    }),
    fauxAssistantMessage('Try the noodles.'),
    capture('Next chapter.'),
    capture('Look up.'),
    capture('Look up.'),
  ]);
  const first = await frames(await post('sessions/s/threads/main/runs', { input: 'Examine the door.' }, true));
  expect(first[0]?.event).toBe('accepted');
  expect(first.filter((e) => e.event === 'run.tool').map((e) => e.data.tool.status)).toEqual(['running', 'success']);
  expect(first.at(-1)?.data.data.status).toBe('completed');
  expect((await fixture.app.request('/api/v1/threads/s/context')).ok).toBe(false);
  const check = () => db.prepare('SELECT * FROM runs WHERE thread_id=? ORDER BY seq').all('main');
  expect(check()[1]!.context_checkpoint_json).not.toContain('A map hangs here.');
  expect(check()[1]!.context_checkpoint_json).not.toContain('Examine the door.');
  await frames(await post('sessions/s/threads/main/runs', { input: 'Continue' }, true));
  const before = {
    runs: check(),
    entries: services.threads.getHistory({ sessionId: 's', threadId: 'main' }),
    usage: services.threads.recordedUsage({ sessionId: 's', threadId: 'main' }),
    events: events.length,
  };
  const body = {
    ...plain,
    input: 'Find the bridge.',
    threadId: 'main',
    agentId: 'story',
    binding: fixture.binding,
    sessionId: 's',
  };
  const changes = () => db.prepare('select total_changes() n').get()!.n;
  const written = changes();
  const temp = await frames(await post('agent/execute', body, true));
  expect(changes()).toBe(written);
  expect(temp.at(-1)).toMatchObject({ event: 'result', data: { data: { text: 'Look up.' } } });
  const solo = await frames(await post('agent/execute', body, true));
  for (const stream of [first, temp, solo]) {
    expect(stream.some((e) => e.event === 'run.delta' && e.data.status === 'streaming')).toBe(true);
    expect(stream.at(-2)?.event).toBe('run.usage');
    expect(stream.at(-1)?.event).toBe('result');
    expect(stream.at(-1)?.data.data.usage.totalTokens).toBeGreaterThan(0);
  }
  expect(supplied).toHaveLength(3);
  const prefix = supplied[0]!;
  const content = ({ role, content }: TranscriptContext['messages'][number]) => ({ role, content });
  for (const messages of supplied.slice(1)) {
    expect(getCurrentTools(messages)).toEqual(getCurrentTools(prefix));
    expect(messages.slice(0, prefix.length).map(content)).toEqual(prefix.map(content));
    const row = JSON.stringify(messages);
    for (const needle of [
      'Examine the door.',
      'A map hangs here.',
      'Try the noodles.',
      'Find the bridge.',
      'Beef noodles',
      'Reader Player',
    ])
      expect(row.split(needle)).toHaveLength(2);
    expect(row).toContain('Next chapter.');
    expect(messages.filter((m) => m.role === 'toolResult')).toHaveLength(1);
  }
  expect({
    runs: check(),
    entries: services.threads.getHistory({ sessionId: 's', threadId: 'main' }),
    usage: services.threads.recordedUsage({ sessionId: 's', threadId: 'main' }),
    events: events.length,
  }).toEqual(before);
  expect(db.prepare('SELECT id FROM runs WHERE thread_id IS NULL').all()).toEqual([]);
  expect(faux.state.callCount).toBe(5);
  expect(events.some((e) => e.event.includes('state_update'))).toBe(false);
  expect((await fixture.app.request('/api/v1/sessions/s/threads/main/usage')).status).toBe(200);
  services.sessions.delete('s');
  expect(check()).toEqual([]);
  expect((await post('agent/execute', body)).ok).toBe(false);
});

it('allows a formal run to finish while a bound execute is continuing after a tool call', async () => {
  const { services, db, faux, events, usecases } = fixture;
  services.worlds.update('world', {
    lorebook: {
      entries: [
        { id: 'menu', title: 'Menu', prompt: 'Beef noodles', load: { mode: 'on_demand', description: 'Daily menu' } },
      ],
    },
  });
  let resume!: () => void;
  const paused = new Promise<void>((resolve) => {
    resume = resolve;
  });
  let continuation = '';
  faux.setResponses([
    fauxAssistantMessage(fauxToolCall('read_materials', { ids: ['menu'] }, { id: 'temp-call' }), {
      stopReason: 'toolUse',
    }),
    async (ctx) => {
      continuation = JSON.stringify(ctx.messages.at(-1));
      await paused;
      return fauxAssistantMessage('Temporary reply');
    },
    fauxAssistantMessage('Formal reply'),
  ]);
  const changes = () => db.prepare('SELECT total_changes() n').get()!.n;
  const before = changes();
  const observed: string[] = [];
  const pending = usecases.runtime.execute({ ...main, agentId: 'story', input: 'Check menu' }, undefined, (event) =>
    observed.push(event),
  );
  try {
    await vi.waitFor(() => expect(continuation).toContain('Beef noodles'));
    expect(services.cache.hasActiveRun('s')).toBe(false);
    expect(changes()).toBe(before);
    expect(events).toEqual([]);
    const formal = await frames(await post('sessions/s/threads/main/runs', { input: 'Continue' }, true));
    expect(formal.at(-1)?.data.data.status).toBe('completed');
    expect(formal.some((frame) => frame.event === 'run.tool')).toBe(false);
  } finally {
    resume();
  }
  const written = changes();
  const published = events.length;
  expect(await pending).toMatchObject({ text: 'Temporary reply' });
  expect(observed.filter((event) => event === 'run.tool')).toHaveLength(2);
  expect(observed.at(-1)).toBe('run.usage');
  expect(changes()).toBe(written);
  expect(events).toHaveLength(published);
  expect(services.threads.listRuns(main).items).toHaveLength(2);
});

it('keeps temporary compaction and usage local even when the subsequent model call fails', async () => {
  const { services, db, faux, hub } = fixture;
  const story = narrativeAgent();
  services.agents.register({
    ...story,
    id: 'short',
    context: { ...story.context, maxContextTokens: 600, maxOutputTokens: 700 },
  });
  const sessionId = 'long';
  const events: SessionEvent[] = [];
  hub.subscribe(sessionId, (event) => events.push(event));
  services.sessions.create({
    id: sessionId,
    worldId: 'world',
    userCharacterId: 'p',
    runtimeConfig: { apiModelConfigId: 'default', agentId: 'short' },
  });
  services.sessions.createOpening(sessionId, 'start', {
    id: 'long-entry',
    parentId: null,
    timestamp: 1,
    payload: { message: replayAssistant('旧'.repeat(3300), 1) },
  });
  const before = db.prepare('SELECT total_changes() n').get();
  faux.setResponses([
    fauxAssistantMessage('Brief summary'),
    fauxAssistantMessage('', { stopReason: 'error', errorMessage: 'failed' }),
  ]);
  const stream = await frames(
    await post('agent/execute', { sessionId, threadId: 'main', agentId: 'short', input: 'Continue' }, true),
  );
  expect(stream.map((frame) => frame.event)).toContain('run.summarized');
  expect(stream.at(-2)?.event).toBe('run.usage');
  expect(stream.at(-1)?.event).toBe('error');
  expect(faux.state.callCount).toBe(2);
  expect(db.prepare('SELECT total_changes() n').get()).toEqual(before);
  expect(services.cache.hasActiveRun(sessionId)).toBe(false);
  expect(events).toEqual([]);
});

it('isolates three namespaces including null, conflict, deletion and cascading cleanup', async () => {
  const { services, db, binding } = fixture;
  const source = { binding, key: 'value' };
  const world = { ...source, binding: { kind: 'world', worldId: 'world', componentId: 'Panel' } };
  const call = async (action: string, body: object) =>
    (await post('sessions/s/threads/main/runs/opening/data/' + action, body)).json();
  expect((await call('get', source)).data).toBeNull();
  expect((await call('set', { ...source, value: null })).data).toEqual({ key: 'value', value: null, version: 1 });
  expect((await call('set', { ...world, value: false })).data.value).toBe(false);
  services.threads.runData(main, 'opening').change('platform:sr', 'value', 42);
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
  const permit = services.cache.acquireRun({ threadId: 'main', sessionId: 's', runId: 'held', worldId: 'world' });
  try {
    let seen = '';
    faux.setResponses([
      (ctx) => {
        seen = JSON.stringify(ctx.messages);
        return fauxAssistantMessage('short', { stopReason: 'length' });
      },
    ]);
    const body = {
      modelConfigId: 'override',
      messages: [{ role: 'user', content: '<%- missing %>' }],
    };
    expect((await (await post('agent/complete', body)).json()).data).toMatchObject({
      text: 'short',
      finishReason: 'length',
    });
    expect(seen).toContain('<%- missing %>');
    expect(seen).not.toContain('locked door');
    expect(
      (await post('agent/execute', { ...body, context: { messages: [{ role: 'toolResult', content: 'forged' }] } }))
        .status,
    ).toBe(400);
    expect((await post('sessions/s/threads/main/runs', { input: 'again' })).status).toBe(409);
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
  expect(services.threads.listRuns(main).items).toHaveLength(1);
});

it('rejects global creation, listing, details and stop', async () => {
  expect((await post('runs', plain)).ok).toBe(false);
  for (const url of ['runs', 'runs/opening']) expect((await fixture.app.request('/api/v1/' + url)).ok).toBe(false);
  expect((await post('runs/opening/stop', {})).ok).toBe(false);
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

it('runs session threads concurrently, holds stopping slots and saves no rejected window', async () => {
  const { services, faux, app } = fixture;
  for (const id of ['alpha', 'beta']) services.threads.create({ sessionId: 's', threadId: id });
  const releases: Array<() => void> = [];
  faux.setResponses(
    ['a', 'b'].map((answer) => async () => {
      await new Promise<void>((resolve) => releases.push(resolve));
      return fauxAssistantMessage(answer);
    }),
  );
  const receipts = await Promise.all(
    ['alpha', 'beta'].map(async (id) => (await (await post('sessions/s/threads/' + id + '/runs', plain)).json()).data),
  );
  await vi.waitFor(() => expect(releases.length).toBe(2));
  try {
    expect((await post('sessions/s/threads/alpha/runs', plain)).status).toBe(409);
    expect((await post('sessions/s/threads/alpha/runs/' + receipts[0].runId + '/stop', {})).status).toBe(200);
    expect(services.threads.getRun({ ...main, threadId: 'alpha' }, receipts[0].runId).status).toBe('stopping');
    expect((await post('sessions/s/threads/alpha/runs', plain)).status).toBe(409);
  } finally {
    for (const release of releases) release();
  }
  await vi.waitFor(() => expect(services.cache.hasActiveRun('s')).toBe(false));
  expect((await app.request('/api/v1/sessions/s/threads/beta')).status).toBe(200);
  expect((await app.request('/api/v1/threads/alpha/context')).status).toBe(404);
  faux.setResponses([fauxAssistantMessage('', { stopReason: 'error', errorMessage: 'context_length_exceeded' })]);
  const stream = await frames(await post('sessions/s/threads/beta/runs', plain, true));
  const rejected = stream[0]?.data.runId;
  expect(stream.at(-1)?.data.data.status).toBe('stopped');
  expect(
    fixture.db
      .prepare("SELECT json_extract(context_checkpoint_json,'$.window') AS w FROM runs WHERE id=?")
      .get(rejected)?.w,
  ).toBeNull();
  expect(services.threads.getRun({ ...main, threadId: 'beta' }, receipts[1].runId).id).toBe(receipts[1].runId);
});

it('keeps reads bounded to the page and the two aggregate columns', () => {
  const { db, services } = fixture;
  const prepare = vi.spyOn(db, 'prepare');
  const sql = () => prepare.mock.calls.map(([statement]) => statement);
  services.threads.listRuns({ sessionId: 's', threadId: 'main' }, { limit: 1 });
  expect(sql().filter((row) => row.includes('FROM entries'))).toHaveLength(1);
  prepare.mockClear();
  services.threads.listRuns({ sessionId: 's', threadId: 'main' }, { beforeSeq: 1 });
  expect(sql().filter((row) => row.includes('FROM entries'))).toHaveLength(0);
  prepare.mockClear();
  expect(services.threads.recordedUsage({ sessionId: 's', threadId: 'main' }).totalTokens).toBe(0);
  expect(sql()).toEqual([expect.stringMatching(/SELECT usage FROM threads WHERE session_id=.*id=/)]);
});

it.each(['sessions/s/threads/main/runs'])('cancels stored execution on a disconnected %s stream', async (path) => {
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
    expect(services.threads.getRun(main, id)).toMatchObject({
      status: 'stopped',
      stopReason: 'cancelled',
    }),
  );
});

async function api(path: string, method = 'GET', body?: unknown) {
  const response = await fixture.app.request('/api/v1/' + path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: response.status, ...(await response.json()) };
}

it('keeps bound plugin tasks out of the public list and rejects obsolete filters', async () => {
  const { agents } = fixture.services;
  const task = { ...narrativeAgent(), id: 'internal' };
  expect(agents.require('internal', [task])).toMatchObject({ id: 'internal' });
  expect(() => agents.require('internal')).toThrow('INVALID_REQUEST');
  for (const path of ['agent-definitions', 'agent-definitions/options']) {
    expect((await api(path + '?source=plugin')).status).toBe(400);
    expect((await api(path + '?search=edited')).status).toBe(400);
    expect((await api(path + '?id=internal')).data.items).toEqual([]);
  }
  expect((await post('agent/execute', { ...plain, agentId: 'internal' })).status).toBe(400);
});

it('protects standard instructions and deletion by stable ID while copies are fully editable', async () => {
  const { services } = fixture;
  services.settings.ensure({ defaultApiModelConfigId: null });
  expect((await api('app-settings', 'PATCH', { defaultAgentId: 'story' })).status).toBe(200);
  const url = 'agent-definitions/items/narrative';
  const original = (await api(url)).data;
  expect(original).toMatchObject({
    editable: true,
    instructionsEditable: false,
    deletable: false,
    isDefault: false,
    referenceCount: 0,
  });
  const { definition, revision } = original;
  const [first, ...rest] = definition.instructions;
  const put = (instructions: unknown[]) =>
    api(url, 'PUT', { definition: { ...definition, instructions }, expectedRevision: revision });
  for (const change of [
    [{ ...first, content: 'rewritten' }, ...rest],
    [{ ...first, enabled: false }, ...rest],
    [{ ...first, name: 'other' }, ...rest],
    [{ ...first, id: 'replacement' }, ...rest],
    [...rest, first],
    rest,
    [...definition.instructions, { id: 'extra', content: 'extra' }],
  ])
    expect((await put(change)).status).toBe(400);
  expect((await api(url)).data).toEqual(original);
  const edited = {
    ...definition,
    name: 'Renamed',
    tools: [],
    context: { ...definition.context, maxOutputTokens: 137, summaryPrompt: 'Custom' },
  };
  expect((await api(url, 'PUT', { definition: edited, expectedRevision: revision })).data).toMatchObject({
    definition: edited,
    revision: 2,
  });
  expect((await put(definition.instructions)).status).toBe(409);
  expect((await api(url, 'DELETE', { expectedRevision: 2 })).status).toBe(409);
  const copy = (await api(url + '/copy', 'POST', {})).data;
  expect(copy).toMatchObject({ editable: true, instructionsEditable: true, deletable: true, revision: 1 });
  expect(copy.definition.id).not.toBe('narrative');
  const copyUrl = 'agent-definitions/items/' + copy.definition.id;
  const update = { ...copy.definition, instructions: [{ ...first, content: 'Changed on copy' }] };
  expect((await api(copyUrl, 'PUT', { definition: update, expectedRevision: 1 })).data.definition).toEqual(update);
  expect((await api(copyUrl, 'DELETE', { expectedRevision: 2 })).status).toBe(200);
  expect(services.agents.require('narrative')).toEqual(edited);

  services.worlds.update('world', {
    lorebook: {
      entries: [{ id: 'key', title: 'Key', prompt: 'Hidden', load: { mode: 'on_demand', description: 'Clue' } }],
    },
  });
  const requests: unknown[] = [];
  fixture.faux.setResponses([
    (ctx, options) => {
      requests.push({ maxTokens: options?.maxTokens, tools: getCurrentTools(ctx.messages).map((tool) => tool.name) });
      return fauxAssistantMessage('ok');
    },
  ]);
  expect((await api('agent/execute', 'POST', { agentId: 'narrative', sessionId: 's', input: 'Look' })).status).toBe(200);
  expect(requests).toEqual([{ maxTokens: 137, tools: [] }]);
});

it('keeps defaults separate from current selection and protects revisions, current references and selection', async () => {
  const { services, usecases } = fixture;
  services.settings.ensure({ defaultApiModelConfigId: null });
  const base = 'agent-definitions';
  const copied = await api(base + '/items/story/copy', 'POST', {});
  expect(copied).toMatchObject({
    status: 201,
    data: { updatedAt: expect.any(Number), revision: 1, editable: true, isDefault: false },
  });
  const definition = copied.data.definition;
  const id = definition.id;
  const url = base + '/items/' + id;
  expect(id).not.toBe('story');
  expect((await api(base + '/items/story', 'PUT', { definition: narrativeAgent(), expectedRevision: 1 })).success).toBe(
    false,
  );
  expect((await api('app-settings', 'PATCH', { defaultAgentId: id })).data.item.defaultAgentId).toBe(id);
  expect(services.sessions.require('s').runtimeConfig.agentId).toBe('story');
  expect((await api(url, 'DELETE', { expectedRevision: 1 })).status).toBe(409);
  const options = (await api(base + '/options?id=' + id)).data.items;
  expect(options).toEqual([
    { name: definition.name, id, updatedAt: expect.any(Number), editable: true, isDefault: true },
  ]);
  const page = (await api(base + '?limit=1')).data;
  expect(page.hasMore).toBe(true);
  expect((await api(base + '?limit=1&cursor=' + encodeURIComponent(page.nextCursor))).data.items[0].id).not.toBe(
    page.items[0].id,
  );
  const create = () => usecases.createSession({ worldId: 'world', openingId: 'start', userCharacterId: 'p' }).item;
  const a = create(),
    b = create();
  expect(a.runtimeConfig.agentId).toBe(id);
  expect((await api(url)).data.referenceCount).toBe(2);
  const edit = { definition: { ...definition, name: 'Edited' }, expectedRevision: 1 };
  expect((await api(url, 'PUT', edit)).status).toBe(409);
  expect((await api(url, 'PUT', { ...edit, expectedReferenceCount: 2 })).data.revision).toBe(2);
  expect((await api(url, 'PUT', { ...edit, expectedReferenceCount: 2 })).status).toBe(409);
  expect((await api(base + '/options?id=' + id)).data.items).toEqual([
    { ...options[0], name: 'Edited', updatedAt: expect.any(Number) },
  ]);
  expect((await api('app-settings', 'PATCH', { defaultAgentId: 'story' })).success).toBe(true);
  expect((await api(url, 'DELETE', { expectedRevision: 2 })).status).toBe(409);
  services.sessions.delete(a.id);
  services.sessions.delete(b.id);
  expect((await api(url, 'DELETE', { expectedRevision: 1 })).status).toBe(409);
  expect((await api(url, 'DELETE', { expectedRevision: 2 })).success).toBe(true);
  expect((await api(url)).status).toBe(404);
  expect((await api('app-settings', 'PATCH', { defaultAgentId: id })).success).toBe(false);
});

it('previews a draft with the main history without writing or invoking a model, even under a thread lock', async () => {
  const { services, faux, db, events } = fixture;
  const permit = services.threads.acquireRun({ ...main, worldId: 'world', runId: 'held' });
  const before = db.prepare('SELECT total_changes() changes').get();
  const definition = { ...narrativeAgent(), instructions: [{ id: 'draft', content: 'Hello <%= user.name %>' }] };
  try {
    const res = await api('agent-definitions/preview', 'POST', { sessionId: 's', input: 'sample', definition });
    expect(res).toMatchObject({ status: 200, data: { needsSummary: false } });
    const { groups, toolTokens, totalTokens, inputLimit, remainingTokens } = res.data;
    expect(groups.map((g: { name: string }) => g.name)).toEqual([
      'instructions',
      'summary',
      'history',
      'materials',
      'input',
    ]);
    expect(JSON.stringify(groups[0])).toContain('Hello Player');
    expect(JSON.stringify(groups[2])).toContain('locked door');
    expect(JSON.stringify(groups[4])).toContain('sample');
    expect(groups.reduce((sum: number, g: { tokens: number }) => sum + g.tokens, toolTokens)).toBe(totalTokens);
    expect(remainingTokens).toBe(inputLimit - totalTokens);
    expect(faux.state.callCount).toBe(0);
    expect(events).toEqual([]);
    expect(db.prepare('SELECT total_changes() changes').get()).toEqual(before);
  } finally {
    services.threads.releaseRun(permit);
  }
  for (const bad of [
    { nodes: [] },
    { contextProviders: ['world'] },
    { source: { kind: 'builtin' } },
    { context: { ...definition.context, enabled: true } },
    { tools: ['unknown'] },
  ]) {
    expect((await api('agent-definitions', 'POST', { definition: { ...definition, ...bad } })).status).toBe(400);
  }
});

it('lists variable names without evaluating providers or attaching a source to the definition', async () => {
  const resolve = vi.fn(() => ({ note: { title: 'private' } }));
  const remove = fixture.services.providers.registerProvider({ id: 'notes', variables: ['note.title'], resolve });
  const { data } = await api('agent-definitions/extensions', 'GET');
  expect(data.variables).toEqual(expect.arrayContaining(['user.name', 'note.title']));
  expect(data.variables).not.toContain('user.input');
  expect(data).not.toHaveProperty('providers');
  expect(resolve).not.toHaveBeenCalled();
  remove();
  expect((await api('agent-definitions/extensions', 'GET')).data.variables).not.toContain('note.title');
});

it('does not look up conversation data on unbound execute or complete and rejects cross-entry control fields', async () => {
  const { services, faux, db } = fixture;
  const sql = vi.spyOn(db, 'prepare'),
    lock = vi.spyOn(services.threads, 'acquireRun');
  const history = vi.spyOn(services.threads, 'getContextHistory');
  const resolve = vi.fn(() => ({ note: 'private' }));
  services.providers.registerProvider({ id: 'notes', resolve });
  const direct = { sessionId: 's', messages: [{ role: 'user', content: '<%= user.name %>' }] };
  faux.setResponses([fauxAssistantMessage('task'), fauxAssistantMessage('answer')]);
  expect((await api('agent/execute', 'POST', { sessionId: 's', agentId: 'story', input: 'task' })).data.text).toBe(
    'task',
  );
  expect(resolve).toHaveBeenCalledOnce();
  expect((await api('agent/complete', 'POST', direct)).data.text).toBe('answer');
  expect(resolve).toHaveBeenCalledOnce();
  expect(lock).not.toHaveBeenCalled();
  expect(history).not.toHaveBeenCalled();
  expect(sql.mock.calls.map(([text]) => text).filter((q) => /\b(?:threads|runs|entries|run_data)\b/i.test(q))).toEqual(
    [],
  );
  const forbidden = [
    { definition: narrativeAgent() },
    { source: 's' },
    { context: {} },
    { options: { messages: [] } },
    { toolChoice: 'none' },
    { options: { toolChoice: 'none' } },
  ];
  for (const [endpoint, body, extra] of [
    ['agent/execute', plain, [{ messages: [] }, { threadId: 'main' }, { agentId: undefined }]],
    [
      'agent/complete',
      direct,
      [{ input: 'no' }, { agentId: 'story' }, { threadId: 'main' }, { messages: [{ role: 'tool', content: 'bad' }] }],
    ],
    ['sessions/s/threads/main/runs', { input: 'no' }, [{ messages: [] }, { agentId: '' }]],
  ] as const) {
    for (const bad of [...extra, ...forbidden])
      expect((await post(endpoint, { ...body, ...bad })).status, endpoint + JSON.stringify(bad)).toBe(400);
  }
  expect(faux.state.callCount).toBe(2);
  expect(services.threads.listRuns(main).items).toHaveLength(1);
});

it('A12 sends the same model input for an implicit run, explicit run and bound execute from identical opening histories', async () => {
  const { services, faux, db } = fixture;
  services.worlds.update('world', {
    lorebook: {
      entries: [{ id: 'key', title: 'Key', prompt: 'A hidden key', load: { mode: 'on_demand', description: 'Clue' } }],
    },
  });
  services.sessions.create({
    id: 'other',
    worldId: 'world',
    userCharacterId: 'p',
    runtimeConfig: { apiModelConfigId: 'default', agentId: 'story' },
  });
  services.sessions.createOpening('other', 'second-opening', {
    id: 'other-entry',
    parentId: null,
    timestamp: 1,
    payload: { message: replayAssistant('There is a locked door.', 1) },
  });
  const requests: unknown[] = [];
  const request = { input: 'Look at the lock', options: { maxOutputTokens: 64 } };
  for (let i = 0; i < 3; i++) {
    faux.setResponses([
      (ctx, opts) => {
        requests.push({
          messages: ctx.messages.map(({ role, content }) => ({ role, content })),
          tools: getCurrentTools(ctx.messages),
          maxTokens: opts?.maxTokens,
          temperature: opts?.temperature,
          reasoning: opts?.reasoning,
        });
        return fauxAssistantMessage('answer');
      },
    ]);
    const before = db.prepare('SELECT total_changes() n').get();
    const stream = await frames(
      await (i === 0
        ? post('agent/execute', { ...request, ...main, agentId: 'story' }, true)
        : post(
            'sessions/' + (i === 1 ? 's' : 'other') + '/threads/main/runs',
            { ...request, ...(i === 2 ? { agentId: 'story' } : {}) },
            true,
          )),
    );
    expect(stream.filter((f) => f.event === 'accepted')).toHaveLength(i === 0 ? 0 : 1);
    expect(stream.at(-1)?.event).toBe('result');
    if (i === 0) expect(db.prepare('SELECT total_changes() n').get()).toEqual(before);
  }
  expect(requests).toHaveLength(3);
  expect(requests[0]).toMatchObject({ tools: [{ name: 'read_materials' }], maxTokens: 64 });
  expect(requests[1]).toEqual(requests[0]);
  expect(requests[2]).toEqual(requests[0]);
});

it('retains the definition used at admission when a personal preset is edited while the model is running', async () => {
  const { services, faux } = fixture;
  const definition = { ...narrativeAgent(), instructions: [{ id: 'first', content: 'before edit' }] };
  const id = services.agents.create(definition);
  services.sessions.update('s', { runtimeConfig: { agentId: id } });
  const prompts: string[] = [];
  faux.setResponses(
    [0, 1].map(() => (ctx: { messages: unknown[] }) => {
      prompts.push(JSON.stringify(ctx.messages));
      return fauxAssistantMessage('ok');
    }),
  );
  const response = await post('sessions/s/threads/main/runs', { input: 'first' }, true);
  services.agents.update(id, { ...definition, id, instructions: [{ id: 'first', content: 'after edit' }] }, 1);
  await frames(response);
  await frames(await post('sessions/s/threads/main/runs', { input: 'second' }, true));
  expect(prompts[0]).toContain('before edit');
  expect(prompts[1]).toContain('after edit');
  expect(prompts[1]).not.toContain('before edit');
});

it('merges read-only and editable presets by modification time before pagination, including identical timestamps', async () => {
  const { services } = fixture;
  const time = vi.spyOn(Date, 'now');
  const definition = narrativeAgent();
  const builtIn = (await api('agent-definitions/items/narrative')).data;
  expect(builtIn.updatedAt).toBeGreaterThan(0);
  const start = builtIn.updatedAt;
  time.mockReturnValue(start - 1000);
  const old = services.agents.create({ ...definition, name: 'old' });
  time.mockReturnValue(start + 1000);
  const same = [
    services.agents.create({ ...definition, name: 'a' }),
    services.agents.create({ ...definition, name: 'b' }),
  ]
    .sort()
    .reverse();
  async function all(path: string) {
    const rows: { id: string; updatedAt: number }[] = [];
    let cursor = '';
    do {
      const result = await api(path + '?limit=1' + cursor);
      expect(result.status).toBe(200);
      expect(result.data.items).toHaveLength(1);
      const item = result.data.items[0];
      expect(item).not.toHaveProperty('source');
      expect(item).not.toHaveProperty('definition');
      expect(rows.map((row) => row.id)).not.toContain(item.id);
      rows.push(item);
      cursor = result.data.nextCursor ? '&cursor=' + encodeURIComponent(result.data.nextCursor) : '';
    } while (cursor);
    return rows.map((row) => row.id);
  }
  const first = await all('agent-definitions');
  expect(first.slice(0, 4)).toEqual([...same, 'narrative', old]);
  expect(await all('agent-definitions/options')).toEqual(first);
  time.mockReturnValue(start + 2000);
  services.agents.update(old, { ...definition, id: old, name: 'renamed' }, 1);
  expect((await all('agent-definitions/options')).slice(0, 4)).toEqual([old, ...same, 'narrative']);
  expect((await api('agent-definitions/items/' + old)).data).not.toHaveProperty('source');
});

it('A38 streams a direct completion and reports timeout usage without acquiring a conversation', async () => {
  const { faux, events, db, services } = fixture;
  const resolve = vi.fn(() => ({ note: 'private' }));
  services.providers.registerProvider({ id: 'notes', resolve });
  const direct = { sessionId: 's', messages: [{ role: 'user', content: 'literal' }] };
  const before = db.prepare('SELECT total_changes() n').get();
  const lookup = vi.spyOn(services.agents, 'require');
  const lock = vi.spyOn(services.threads, 'acquireRun');
  faux.setResponses([
    fauxAssistantMessage('reply'),
    async (_, options) => {
      await new Promise<void>((resolve) => {
        if (options?.signal?.aborted) resolve();
        else options?.signal?.addEventListener('abort', () => resolve(), { once: true });
      });
      return fauxAssistantMessage('too late');
    },
  ]);
  const success = await frames(await post('agent/complete', direct, true));
  expect(
    success
      .filter((e) => e.event === 'run.delta')
      .map((e) => e.data.messages[0].delta.content)
      .join(''),
  ).toBe('reply');
  expect(success.filter((e) => e.event === 'run.usage')).toHaveLength(1);
  expect(success.at(-1)).toMatchObject({ event: 'result', data: { data: { text: 'reply' } } });
  const timeout = await frames(await post('agent/complete', { ...direct, timeoutMs: 75 }, true));
  expect(timeout.at(-2)).toMatchObject({ event: 'run.usage', data: { usage: { complete: false } } });
  expect(timeout.at(-1)).toMatchObject({ event: 'error', data: { errorCode: 'AGENT_TIMEOUT' } });
  expect(faux.state.callCount).toBe(2);
  expect(lookup).not.toHaveBeenCalled();
  expect(lock).not.toHaveBeenCalled();
  expect(events).toEqual([]);
  expect(db.prepare('SELECT total_changes() n').get()).toEqual(before);
});

it('isolates automatic variables and matched materials across concurrent worlds using the same preset', async () => {
  const { services, faux } = fixture;
  services.worlds.create({
    id: 'sea',
    name: 'Sea',
    specVersion: '0.8',
    publication: worldPublication(),
    characters: [{ id: 'p', name: 'Sailor', user_selectable: true }],
    openings: [{ id: 'start', name: 'Start', content: 'Dock' }],
    lorebook: {
      entries: [
        {
          id: 'port',
          title: 'Port',
          prompt: 'Harbor <%- user.name %>',
          load: { mode: 'on_mention', keywords: ['water'] },
        },
      ],
    },
  });
  services.sessions.create({
    id: 'boat',
    worldId: 'sea',
    userCharacterId: 'p',
    runtimeConfig: { apiModelConfigId: 'default', agentId: 'story' },
  });
  const captured: string[] = [];
  faux.setResponses(
    [0, 1].map(() => (ctx) => {
      captured.push(JSON.stringify(ctx.messages));
      return fauxAssistantMessage('ok');
    }),
  );
  const responses = await Promise.all(
    ['s', 'boat'].map((sessionId) => api('agent/execute', 'POST', { sessionId, input: 'water', agentId: 'story' })),
  );
  expect(responses.map((r) => r.status)).toEqual([200, 200]);
  expect(captured).toHaveLength(2);
  const home = captured.find((text) => text.includes('Reader Player'));
  const sea = captured.find((text) => text.includes('Reader Sailor'));
  expect(home).toBeDefined();
  expect(home).not.toMatch(/Sailor|Harbor/);
  expect(sea).toContain('Harbor Sailor');
  expect(sea).not.toContain('Player');
});

it('keeps the current input literal, matching materials even with no instructions or tools', async () => {
  const { services, faux } = fixture;
  services.worlds.update('world', {
    lorebook: {
      entries: [
        {
          id: 'matched',
          title: 'Key',
          prompt: 'Clue for <%- user.name %>',
          load: { mode: 'on_mention', keywords: ['door'] },
        },
        { id: 'unused', title: 'Unused', prompt: 'Hidden', load: { mode: 'always' } },
      ],
    },
  });
  const input = 'door <%- user.name %>';
  let messages: unknown[] = [];
  faux.setResponses([
    (ctx) => {
      messages = ctx.messages;
      return fauxAssistantMessage('ok');
    },
  ]);
  expect((await api('agent/execute', 'POST', { sessionId: 's', agentId: 'suggest', input })).status).toBe(200);
  expect(messages).toMatchObject([
    { content: expect.stringContaining('Clue for Player') },
    { role: 'user', content: input },
  ]);
  expect(JSON.stringify(messages)).not.toContain('Hidden');
});

it('rejects a provider conflict before admission and releases the formal thread for the next run', async () => {
  const { services, faux } = fixture;
  const remove = services.providers.registerProvider({ id: 'shadow', resolve: () => ({ user: { input: 'private' } }) });
  const start = () => post('sessions/s/threads/main/runs', { input: 'read' });
  const failure = await start();
  expect(failure.status).toBe(400);
  expect(await failure.text()).not.toContain('private');
  expect(services.threads.listRuns(main).items).toHaveLength(1);
  expect(faux.state.callCount).toBe(0);
  remove();
  faux.setResponses([fauxAssistantMessage('ok')]);
  const ok = await start();
  expect(ok.ok).toBe(true);
  await ok.text();
  expect(services.threads.listRuns(main).items).toHaveLength(2);
});
