import { afterEach, beforeEach, it, expect, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createModels, fauxProvider, fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-ai';
import { createServices } from '../../../app/services.js';
import { createUsecases } from '../../../app/usecases.js';
import { createApp } from '../../../app/create-app.js';
import { openDatabase } from '../../../infrastructure/database/connection.js';
import { bindTransaction } from '../../../infrastructure/database/transaction.js';
import { EventHub } from '../../../infrastructure/events/event-hub.js';
import { fixtureOfficialId, testPluginDistribution } from '../../../testing/plugin-distribution.js';
import { memoryCredentials } from '../../../testing/credentials.js';
import { narrativeAgent, worldPublication } from '../../../testing/fixtures.js';
import { emptyUsage } from '../../../shared/usage.js';

const root = '/sessions/one/threads';
const chat = root + '/chat';
const target = { sessionId: 'one', threadId: 'chat' };
const execute = { ...target, input: 'read', agentId: 'story' };
const world = { kind: 'world', worldId: 'world', componentId: 'Panel' };

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'sr-threads-'));
  const db = openDatabase(':memory:');
  const provider = fauxProvider({ tokenSize: { min: 1, max: 1 } });
  const registry = createModels();
  registry.setProvider(provider.provider);
  const services = createServices(db, dir, memoryCredentials(), testPluginDistribution(), registry);
  await services.plugins.initialize();
  const plugin = {
    kind: 'plugin',
    componentId: 'Panel',
    packageId: fixtureOfficialId,
    instance: services.plugins.requireStagePlugin(fixtureOfficialId).instance,
  };
  const model = provider.getModel();
  const credentialRef = services.credentials.referenceFor('model');
  services.models.create({ id: 'model', name: 'Model', providerId: model.provider, modelId: model.id, credentialRef });
  await services.credentials.set(credentialRef, 'test');
  services.agents.register({ ...narrativeAgent(), tools: [], instructions: [] });
  services.worlds.create({
    id: 'world',
    name: 'World',
    specVersion: '0.8',
    publication: worldPublication(),
    characters: [{ id: 'p', name: 'Player', user_selectable: true }],
    openings: [{ id: 'start', name: 'Start', content: 'Opening' }],
  });
  const hub = new EventHub();
  const usecases = createUsecases({ services, transaction: bindTransaction(db), events: hub });
  for (const id of ['one', 'two', 'denied'])
    usecases.createSession({
      id,
      worldId: 'world',
      openingId: 'start',
      userCharacterId: 'p',
      runtimeConfig: { apiModelConfigId: 'model', agentId: 'story' },
    });
  const app = createApp({ services, events: hub, usecases, canAccessSession: (id) => id !== 'denied' });
  const request = (method: string, path: string, body?: unknown, signal?: AbortSignal) =>
    app.request('/api/v1' + path, {
      method,
      signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  const post = (path: string, body: unknown, signal?: AbortSignal) => request('POST', path, body, signal);
  return {
    db,
    services,
    hub,
    usecases,
    plugin,
    provider,
    request,
    post,
    async close() {
      await app.shutdown();
      db.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
let f: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  f = await setup();
});
afterEach(async () => {
  vi.restoreAllMocks();
  await f.close();
});
async function read(response: Response, status = 200) {
  const body = await response.json();
  expect(response.status, JSON.stringify(body)).toBe(status);
  expect(body.success).toBe(status < 300);
  return body.success ? body.data : body.errorCode;
}

async function waitForAbort(_context: unknown, options?: { signal?: AbortSignal }) {
  const signal = options?.signal;
  if (!signal) throw Error('Expected a cancellable request');
  if (!signal.aborted)
    await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }));
  return fauxAssistantMessage('late');
}

it('creates empty chats once per session, safely encodes local IDs and scopes cursors', async () => {
  const { request, post, services, provider } = f;
  const before = services.sessions.require('one');
  const responses = await Promise.all([post(root, { id: 'chat' }), post(root, { id: 'chat' })]);
  expect(responses.map((r) => r.status).sort()).toEqual([201, 409]);
  expect(await read(await post('/sessions/two/threads', { id: 'chat' }), 201)).toEqual({ id: 'chat' });
  expect(await read(await request('GET', chat))).toEqual({ id: 'chat' });
  expect(await read(await request('GET', chat + '/runs'))).toMatchObject({
    items: [],
    tipEntryId: null,
    activeRunId: null,
  });
  expect(await read(await request('GET', chat + '/usage'))).toMatchObject(emptyUsage());
  expect(await read(await request('DELETE', root + '/main'), 400)).toBe('INVALID_REQUEST');
  for (const id of ['main', '', ' trailing', 'trailing '])
    expect(await read(await post(root, { id }), 400)).toBe('INVALID_REQUEST');
  for (const id of ['.', '..', '~', '~name', '雪 /群聊 ?#%', '%2F']) {
    const path = root + '/' + encodeURIComponent(['.', '..'].includes(id) || id.startsWith('~') ? '~' + id : id);
    expect(await read(await post(root, { id }), 201)).toEqual({ id });
    expect(await read(await request('GET', path))).toEqual({ id });
    expect(await read(await request('DELETE', path))).toEqual({ deleted: true });
  }
  const first = await read(await request('GET', root + '?limit=1'));
  const second = await read(await request('GET', root + '?limit=1&cursor=' + first.nextCursor));
  expect([...first.items, ...second.items].map((item) => item.id).sort()).toEqual(['chat', 'main']);
  expect(second.nextCursor).toBeNull();
  expect(await read(await request('GET', '/sessions/two/threads?cursor=' + first.nextCursor), 400)).toBe(
    'INVALID_REQUEST',
  );
  expect(services.sessions.require('one')).toEqual(before);
  expect(provider.state.callCount).toBe(0);
});

it('rejects crossing sessions or targeting an absent thread before generation and never repairs corrupt stores', async () => {
  const { request, post, services, db, provider } = f;
  for (const [method, path] of [
    ['GET', '/threads'],
    ['POST', '/threads'],
    ['GET', '/threads/main'],
    ['DELETE', '/threads/chat'],
    ['POST', '/threads/chat/runs'],
    ['GET', '/events'],
  ] as const) {
    expect(
      await read(await request(method, '/sessions/denied' + path, method === 'GET' ? undefined : { id: 'chat' }), 404),
    ).toBe('SESSION_NOT_FOUND');
  }
  expect(await read(await post('/agent/execute', { ...execute, sessionId: 'denied' }), 404)).toBe('SESSION_NOT_FOUND');
  expect(await read(await post('/agent/execute', { ...execute, threadId: '' }), 400)).toBe('INVALID_REQUEST');
  expect(await read(await post('/agent/execute', execute), 404)).toBe('THREAD_NOT_FOUND');
  expect(await read(await post(chat + '/runs', { input: 'hi' }), 404)).toBe('THREAD_NOT_FOUND');
  const one = services.sessions.require('one').tipEntryId!;
  const two = services.sessions.require('two').tipEntryId!;
  expect(() => db.prepare("UPDATE threads SET tip_entry_id=? WHERE session_id='two' AND id='main'").run(one)).toThrow();
  expect(() => db.prepare('UPDATE entries SET parent_id=? WHERE id=?').run(one, two)).toThrow();
  expect(() =>
    db.prepare('UPDATE entries SET run_id=(SELECT run_id FROM entries WHERE id=?) WHERE id=?').run(one, two),
  ).toThrow();
  db.prepare("DELETE FROM threads WHERE session_id='one' AND id='main'").run();
  expect(() => services.sessions.require('one')).toThrow('INVALID_NARRATIVE_HISTORY');
  expect(services.threads.list('one', 20).items).toEqual([]);
  expect(services.sessions.require('two').tipEntryId).toBe(two);
  expect(provider.state.callCount).toBe(0);
});

it('shares a chat between extensions while isolating RunData and scoped stop identity', async () => {
  const { request, post, plugin, provider, services, db } = f;
  expect(await read(await request('GET', '/sessions/one/events?threadId=chat'), 400)).toBe('INVALID_REQUEST');
  const stream = await request('GET', '/sessions/one/events');
  const reader = stream.body!.getReader();
  const decoder = new TextDecoder();
  const frame = async () => decoder.decode((await reader.read()).value);
  expect(await frame()).toContain(': connected');
  await read(await post(root, { id: 'chat' }), 201);
  expect(await frame()).toContain('event: thread.created');
  provider.setResponses([
    waitForAbort,
    fauxAssistantMessage('concurrent read'),
    fauxAssistantMessage('world reply'),
  ]);
  const run = await read(await post(chat + '/runs', { binding: plugin, input: 'hello' }), 202);
  expect(run).toMatchObject(target);
  const path = chat + '/runs/' + run.runId;
  expect(await frame()).toContain('event: run.created');
  await vi.waitFor(() => expect(provider.state.callCount).toBe(1));
  for (const method of ['GET', 'POST']) {
    const url = root + '/main/runs/' + run.runId + (method === 'POST' ? '/stop' : '');
    expect(await read(await request(method, url), 404)).toBe('RUN_NOT_FOUND');
  }
  expect(await read(await post(chat + '/runs', { input: 'again' }), 409)).toBe('RUN_ALREADY_ACTIVE');
  expect(await read(await post('/agent/execute', execute))).toMatchObject({ text: 'concurrent read' });
  expect(await read(await request('DELETE', chat), 409)).toBe('RUN_ALREADY_ACTIVE');
  expect(await read(await post(path + '/stop', {}))).toMatchObject({ runId: run.runId, stopping: true });
  await vi.waitFor(() => expect(services.threads.getRun(target, run.runId).status).toBe('stopped'));
  const next = await read(await post(chat + '/runs', { binding: world, input: 'second' }), 202);
  await vi.waitFor(() => expect(services.threads.getRun(target, next.runId).status).toBe('completed'));
  const events = [];
  for (let i = 0; i < 20; i++) {
    const message = await frame();
    const data = JSON.parse(message.split('data: ')[1]!);
    expect(data).toMatchObject({
      ...target,
      runId: expect.stringMatching(new RegExp('^(' + run.runId + '|' + next.runId + ')$')),
    });
    events.push(message.split('\n')[0]);
    if (message.includes('event: run.completed')) break;
  }
  expect(events).toEqual(
    expect.arrayContaining([
      'event: run.stopped',
      'event: run.created',
      'event: run.delta',
      'event: run.usage',
      'event: run.completed',
    ]),
  );
  await reader.cancel();
  const page = await read(await request('GET', chat + '/runs?limit=1'));
  expect(page.items[0].id).toBe(next.runId);
  expect(await read(await request('GET', root + '/main/runs?cursor=' + page.nextCursor), 400)).toBe('INVALID_REQUEST');
  const command = { binding: plugin, key: 'result' };
  expect(await read(await post(path + '/data/set', { ...command, value: 1, version: 0 }))).toEqual({
    key: 'result',
    value: 1,
    version: 1,
  });
  const otherKey = { ...command, binding: world };
  expect(await read(await post(path + '/data/get', otherKey))).toBeNull();
  expect(await read(await post(path + '/data/set', { ...otherKey, value: null }))).toEqual({
    key: 'result',
    value: null,
    version: 1,
  });
  expect(await read(await post(path + '/data/delete', { ...otherKey, version: 1 }))).toEqual({ deleted: true });
  expect(await read(await post(path + '/data/get', otherKey))).toBeNull();
  expect(await read(await post(path + '/data/set', { ...command, value: 2, version: 0 }), 409)).toBe(
    'REFERENCE_CONFLICT',
  );
  expect(await read(await post(path + '/data/get', command))).toEqual({ key: 'result', value: 1, version: 1 });
  expect(await read(await post(path.replace('/chat/', '/main/') + '/data/get', command), 404)).toBe('RUN_NOT_FOUND');
  expect(await read(await request('DELETE', chat))).toEqual({ deleted: true });
  for (const table of ['runs', 'entries', 'run_data'])
    expect(
      db
        .prepare('SELECT count(*) as n FROM ' + table + ' WHERE ' + (table === 'runs' ? 'id' : 'run_id') + ' IN (?,?)')
        .get(run.runId, next.runId)?.n,
    ).toBe(0);
  expect(services.threads.listRuns({ sessionId: 'one', threadId: 'main' }).items).toHaveLength(1);
  await read(await request('DELETE', '/sessions/one'));
  expect(services.threads.list('one', 5).items).toEqual([]);
  expect(services.threads.list('two', 5).items).toEqual([{ id: 'main' }]);
  expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
});

it('allows concurrent execute and unrelated work without claiming a run or blocking edits and deletion', async () => {
  const { services, provider, request, post, db } = f;
  await read(await post(root, { id: 'chat' }), 201);
  const abort = new AbortController();
  provider.setResponses([
    waitForAbort,
    fauxAssistantMessage('same thread'),
    fauxAssistantMessage('other'),
    fauxAssistantMessage('temporary'),
    fauxAssistantMessage('direct'),
  ]);
  const changes = () => db.prepare('SELECT total_changes() n').get()!.n;
  const before = changes();
  const executing = post('/agent/execute', execute, abort.signal);
  try {
    await vi.waitFor(() => expect(provider.state.callCount).toBe(1));
    expect(services.cache.hasExecution(target)).toBe(false);
    expect(services.cache.hasActiveRun('one')).toBe(false);
    expect(await read(await post('/agent/execute', execute))).toMatchObject({ text: 'same thread' });
    expect(changes()).toBe(before);
    expect(await read(await request('GET', chat + '/runs'))).toMatchObject({ activeRunId: null, items: [] });
    const accepted = await read(await post(root + '/main/runs', { input: 'concurrent' }), 202);
    await vi.waitFor(() =>
      expect(services.threads.getRun({ ...target, threadId: 'main' }, accepted.runId).status).toBe('completed'),
    );
    expect(() => services.cache.assertGlobalStateWrite('world')).not.toThrow();
    expect(() => services.cache.assertWorldUpdateAvailable('world')).not.toThrow();
    services.sessions.setState('one', {});
    expect(await read(await request('PATCH', '/sessions/one', { title: 'test' }))).toMatchObject({
      item: { title: 'test' },
    });
    expect(await read(await post('/agent/execute', { ...execute, threadId: undefined }))).toMatchObject({
      text: 'temporary',
    });
    expect(
      await read(await post('/agent/complete', { sessionId: 'one', messages: [{ role: 'user', content: 'text' }] })),
    ).toMatchObject({ text: 'direct' });
    expect(provider.state.callCount).toBe(5);
    expect(services.threads.recordedUsage(target)).toEqual(emptyUsage());
    expect(services.threads.tip(target)).toBeNull();
    expect(services.threads.listRuns(target).items).toEqual([]);
    expect(await read(await request('DELETE', chat))).toEqual({ deleted: true });
    expect(await read(await request('DELETE', '/sessions/one'))).toEqual({ id: 'one' });
  } finally {
    abort.abort();
  }
  expect(await read(await executing, 409)).toBe('RUN_STOPPED');
  expect(services.sessions.exists('one')).toBe(false);
  expect(services.threads.exists(target)).toBe(false);
});

it('cancels only the selected execute and drains the remaining invocation on shutdown', async () => {
  const { services, provider, usecases, db } = f;
  services.threads.create(target);
  const before = db.prepare('SELECT total_changes() n').get();
  const abort = new AbortController();
  const observed: string[] = [];
  provider.setResponses([waitForAbort, waitForAbort]);
  const first = usecases.runtime.execute(execute, abort.signal);
  const second = usecases.runtime.execute(execute, undefined, (event) => observed.push(event));
  await vi.waitFor(() => expect(provider.state.callCount).toBe(2));
  abort.abort();
  await expect(first).rejects.toThrow('RUN_STOPPED');
  expect(observed).not.toContain('run.usage');
  const stopped = expect(second).rejects.toThrow('SERVER_SHUTTING_DOWN');
  await usecases.runtime.shutdown();
  expect(observed.at(-1)).toBe('run.usage');
  await stopped;
  expect(services.cache.hasActiveRun('one')).toBe(false);
  expect(db.prepare('SELECT total_changes() n').get()).toEqual(before);
});

it('admits a run during execute and cancelling execute cannot release the run lock', async () => {
  const { services, provider, request, post } = f;
  await read(await post(root, { id: 'chat' }), 201);
  const abort = new AbortController();
  provider.setResponses([waitForAbort, waitForAbort]);
  const executing = post('/agent/execute', execute, abort.signal);
  try {
    await vi.waitFor(() => expect(provider.state.callCount).toBe(1));
    const run = await read(await post(chat + '/runs', { input: 'continue' }), 202);
    await vi.waitFor(() => expect(provider.state.callCount).toBe(2));
    abort.abort();
    expect(await read(await executing, 409)).toBe('RUN_STOPPED');
    expect(services.cache.hasExecution(target)).toBe(true);
    expect(await read(await post(chat + '/runs', { input: 'busy' }), 409)).toBe('RUN_ALREADY_ACTIVE');
    expect(await read(await request('DELETE', chat), 409)).toBe('RUN_ALREADY_ACTIVE');
    expect(await read(await request('DELETE', '/sessions/one'), 409)).toBe('SESSION_WRITE_LOCKED');
    expect(await read(await request('PATCH', '/sessions/one', { title: 'test' }), 409)).toBe('SESSION_WRITE_LOCKED');
    expect(() => services.cache.assertGlobalStateWrite('world')).toThrow('STATE_WRITE_LOCKED');
    expect(() => services.sessions.setState('one', {})).toThrow('STATE_WRITE_LOCKED');
    await read(await post(chat + '/runs/' + run.runId + '/stop', {}));
    await vi.waitFor(() => expect(services.threads.getRun(target, run.runId).status).toBe('stopped'));
    expect(services.cache.hasActiveRun('one')).toBe(false);
    expect(services.threads.listRuns(target).items).toHaveLength(1);
  } finally {
    abort.abort();
  }
});

it('locks only formal runs during preparation and handles rejection, timeout and rollback', async () => {
  const { services, provider, post, usecases, db } = f;
  await read(await post(root, { id: 'chat' }), 201);
  const prepare = usecases.context.prepareTurn;
  let unblock!: () => void;
  const paused = new Promise<void>((resolve) => {
    unblock = resolve;
  });
  vi.spyOn(usecases.context, 'prepareTurn').mockImplementationOnce(async (input) => {
    await paused;
    return prepare(input);
  });
  const abort = new AbortController();
  const pending = post(chat + '/runs', { input: 'prepare' }, abort.signal);
  try {
    await vi.waitFor(() => expect(services.cache.hasExecution(target)).toBe(true));
    expect(services.threads.listRuns(target).items).toEqual([]);
    expect(await read(await post(chat + '/runs', { input: 'again' }), 409)).toBe('RUN_ALREADY_ACTIVE');
    provider.setResponses([fauxAssistantMessage('while preparing')]);
    expect(await read(await post('/agent/execute', execute))).toMatchObject({ text: 'while preparing' });
    expect(services.cache.hasExecution(target)).toBe(true);
  } finally {
    abort.abort();
    unblock();
  }
  expect(await read(await pending, 409)).toBe('RUN_STOPPED');
  expect(services.cache.hasExecution(target)).toBe(false);
  db.exec("CREATE TRIGGER reject_entry BEFORE INSERT ON entries BEGIN SELECT RAISE(ABORT,'reject entry'); END");
  expect((await post(chat + '/runs', { input: 'rollback' })).status).toBe(500);
  db.exec('DROP TRIGGER reject_entry');
  expect(services.cache.hasExecution(target)).toBe(false);
  expect(services.threads.listRuns(target).items).toEqual([]);
  expect(provider.state.callCount).toBe(1);
  provider.setResponses([waitForAbort, fauxAssistantMessage('retry')]);
  expect(await read(await post('/agent/execute', { ...execute, timeoutMs: 50 }), 504)).toBe('AGENT_TIMEOUT');
  expect(services.cache.hasExecution(target)).toBe(false);
  expect(await read(await post('/agent/execute', execute))).toMatchObject({ text: 'retry' });
  expect(services.threads.listRuns(target).items).toEqual([]);
});

it('restores a retained material and input exactly once across closed tool batches and advancing summaries', () => {
  const {
    services: { threads },
  } = f;
  threads.create(target);
  const permit = threads.acquireRun({ ...target, worldId: 'world', runId: 'tools' });
  const receipt = threads.createRun(permit, 'input', 'story', [{ kind: 'lorebook', id: 'map', text: 'A map' }], null);
  const diagnostics = { inputTokens: 20, maxContextTokens: 2048, maxOutputTokens: 80, budgetFailure: null };
  const usage = emptyUsage();
  expect(threads.previewTip(target)).toBeNull();
  expect(() =>
    threads.progress(permit, usage, {
      compactionId: null,
      throughEntryId: threads.tip({ ...target, threadId: 'main' }),
      diagnostics,
    }),
  ).toThrow();
  expect(() =>
    threads.progress(permit, usage, {
      compactionId: null,
      throughEntryId: receipt.userEntryId,
      diagnostics,
      ...{ parts: ['private'] },
    }),
  ).toThrow();
  const batch = (id: string) => {
    threads.saveAssistant(permit, {
      id,
      status: 'complete',
      message: fauxAssistantMessage(fauxToolCall('example', {}, { id }), { stopReason: 'toolUse' }),
    });
    return threads.appendToolResult(
      permit,
      {
        role: 'toolResult',
        toolCallId: id,
        toolName: 'example',
        timestamp: 1,
        content: [{ type: 'text', text: 'done' }],
        details: [],
        isError: false,
      },
      {
        assistantEntryId: id,
        order: 0,
        source: 'pi',
        status: 'success',
        display: { label: 'example', summary: 'done' },
      },
    ).id;
  };
  const one = batch('one');
  const two = batch('two');
  const cut = {
    id: 'cut',
    parentId: two,
    text: 'first summary',
    tokensBefore: 80,
    coveredThroughEntryId: one,
    firstKeptEntryId: 'two',
    retainedInputEntryId: receipt.userEntryId,
  };
  expect(() => threads.saveCompaction(permit, { ...cut, firstKeptEntryId: two }, usage)).toThrow(
    'INVALID_NARRATIVE_HISTORY',
  );
  threads.saveCompaction(permit, cut, usage);
  threads.progress(permit, usage, { compactionId: 'cut', throughEntryId: two, diagnostics });
  threads.settleRun(permit, 'cancelled', { usage });
  threads.releaseRun(permit);
  expect(threads.previewTip(target)).toBe('cut');
  const restore = () => threads.getContextHistory(target, threads.tip(target)!);
  expect([...restore().pages].flat().map((e) => e.id)).toEqual([
    ...receipt.materialIds,
    receipt.userEntryId,
    'two',
    two,
  ]);
  expect(restore().materials).toEqual([{ kind: 'lorebook', id: 'map' }]);
  const next = threads.acquireRun({ ...permit, runId: 'next' });
  const latest = threads.createRun(next, 'continue', 'story', [], 'cut');
  threads.saveCompaction(
    next,
    {
      id: 'later',
      text: 'second summary',
      tokensBefore: 30,
      parentId: latest.userEntryId,
      coveredThroughEntryId: receipt.userEntryId,
      firstKeptEntryId: 'two',
    },
    usage,
  );
  expect(restore().materials).toEqual([]);
  expect([...restore().pages].flat().map((e) => e.id)).toEqual(['two', two, latest.userEntryId]);
  expect(restore().summary?.extData.coveredThroughEntryId).toBe(one);
  threads.settleRun(next, null, { usage });
  threads.releaseRun(next);
});

it('selects a registered preset without changing conversation identity or accepting stale edits', async () => {
  const { request, services, post, db, hub } = f;
  const notified = vi.fn();
  hub.subscribe('new', notified);
  const created = await read(
    await post('/sessions', {
      id: 'new',
      worldId: 'world',
      openingId: 'start',
      userCharacterId: 'p',
      runtimeConfig: { apiModelConfigId: 'model', agentId: 'story' },
    }),
    201,
  );
  const { opening, item } = created;
  expect(opening.threadId).toBe('main');
  expect(opening.message).toMatchObject({ role: 'assistant', status: 'complete', content: 'Opening' });
  expect(item.tipEntryId).toBe(opening.message.id);
  expect(services.sessions.countByAgentId('story')).toBe(4);
  for (let i = 0; i < 2; i++) {
    expect((await read(await request('GET', '/sessions/new'))).item).toMatchObject(item);
    expect(await read(await request('GET', '/sessions/new/threads'))).toEqual({
      items: [{ id: 'main' }],
      nextCursor: null,
    });
    const page = await read(await request('GET', '/sessions/new/threads/main/runs'));
    expect(page.items).toMatchObject([
      { id: opening.runId, status: 'completed', usage: emptyUsage(), messages: [opening.message] },
    ]);
  }
  expect(notified).toHaveBeenCalledTimes(1);
  expect(notified.mock.calls[0]?.[0].event).toBe('session.created');
  expect(db.prepare('SELECT * FROM run_data').all()).toEqual([]);
  const changed = await read(
    await request('PATCH', '/sessions/new', { expectedAgentId: 'story', runtimeConfig: { agentId: 'narrative' } }),
  );
  expect(changed.item).toMatchObject({
    tipEntryId: item.tipEntryId,
    runtimeConfig: { ...item.runtimeConfig, agentId: 'narrative' },
  });
  expect(services.sessions.countByAgentId('story')).toBe(3);
  expect(
    await read(
      await request('PATCH', '/sessions/new', { expectedAgentId: 'story', runtimeConfig: { agentId: 'story' } }),
      409,
    ),
  ).toBe('REFERENCE_CONFLICT');
  expect(services.sessions.require('new').runtimeConfig.agentId).toBe('narrative');
});

it('settles interrupted chats independently and never repeats an earlier commit when recovery resumes', async () => {
  const {
    db,
    services: { threads },
  } = f;
  for (const sessionId of ['one', 'two']) {
    const ref = { ...target, sessionId };
    threads.create(ref);
    const permit = threads.acquireRun({ ...ref, worldId: 'world', runId: sessionId });
    threads.createRun(permit, 'hello', 'story', [], null);
    const n = sessionId === 'one' ? 9 : 10;
    threads.progress(permit, { ...emptyUsage(), inputTokens: n, totalTokens: n });
    if (sessionId === 'two') threads.markStopping(ref, sessionId);
    threads.releaseRun(permit);
  }
  db.exec(`CREATE TEMP TRIGGER reject_finish BEFORE UPDATE OF usage ON threads WHEN NEW.session_id='two'
    BEGIN SELECT RAISE(ABORT,'cannot settle'); END`);
  expect(() => threads.recoverInterruptedRuns()).toThrow('cannot settle');
  const other = { ...target, sessionId: 'two' };
  expect(threads.recordedUsage(target)).toMatchObject({ totalTokens: 9, complete: false });
  expect(threads.recordedUsage(other)).toEqual(emptyUsage());
  expect(() => threads.delete(other)).toThrow('RUN_ALREADY_ACTIVE');
  expect(() => threads.acquireRun({ ...other, worldId: 'world', runId: 'retry' })).toThrow('RUN_ALREADY_ACTIVE');
  f.provider.setResponses([fauxAssistantMessage('read during recovery')]);
  expect(await read(await f.post('/agent/execute', { ...execute, ...other }))).toMatchObject({
    text: 'read during recovery',
  });
  expect(threads.getRun(other, 'two').status).toBe('stopping');
  db.exec('DROP TRIGGER reject_finish');
  threads.recoverInterruptedRuns();
  threads.recoverInterruptedRuns();
  expect(threads.recordedUsage(target)).toMatchObject({ totalTokens: 9, complete: false });
  expect(threads.recordedUsage(other)).toMatchObject({ totalTokens: 10, complete: false });
  expect(threads.getRun(target, 'one').stopReason).toBe('server_shutdown');
  expect(threads.getRun(other, 'two').stopReason).toBe('cancelled');
});
