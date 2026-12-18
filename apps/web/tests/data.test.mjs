import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sessionOperations } from '../src/stage-host/commands.ts';
import { ComponentScopes } from '../src/stage-host/component-scopes.ts';
import { StageBridge } from '../src/stage-frame-protocol.ts';
import { createBindings } from '../../../packages/sr-sdk/src/stage/capabilities.ts';

import { SessionRuntime } from '../../../packages/sr-sdk/src/stage/runtime.ts';
function fixture(session = 's') {
  const lifetime = new AbortController();
  const scopes = new ComponentScopes('world', lifetime.signal);
  const keys = scopes.bind({ code: { Card: '' }, errors: {} });
  const host = sessionOperations(session, 'world', undefined, scopes);
  const sdk = createBindings(
    (method, input, signal, ...controls) => host.dispatch(method, input, signal ?? lifetime.signal, ...controls),
    keys.Card,
  );
  sdk.session = new SessionRuntime(sdk.command).session(sdk.command, keys.Card);
  return { sdk, host, keys, lifetime };
}
const ok = (data) => ({ success: true, errorCode: null, errorMessage: '', data });
const events = (frames) =>
  new Response(frames.map(([event, data]) => 'event: ' + event + '\ndata: ' + JSON.stringify(data) + '\n\n').join(''), {
    headers: { 'content-type': 'text/event-stream' },
  });
const usage = {
  inputTokens: 10,
  outputTokens: 9,
  totalTokens: 19,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  complete: true,
};
const input = Object.freeze({ agentId: 'agent', input: 'next', options: { maxOutputTokens: 30 } });

test('all three invocation forms stream events and resolve to the final result without changing input', async (t) => {
  const { sdk } = fixture();
  const paths = [];
  const raw = { messages: [{ role: 'user', content: 'hi' }], options: input.options };
  const result = { text: '好', usage };
  t.mock.method(globalThis, 'fetch', async (path, init) => {
    paths.push(path);
    const recorded = path.endsWith('/runs');
    const body = JSON.parse(init.body);
    assert.equal(init.headers.get('accept'), 'text/event-stream');
    if (path.endsWith('/complete')) {
      assert.equal(body.agentId, undefined);
      assert.equal(body.binding, undefined);
      assert.deepEqual(body.messages, raw.messages);
    } else {
      assert.equal(body.agentId, 'agent');
      assert.equal(body.binding.componentId, 'Card');
    }
    assert.equal(body.sessionId, recorded ? undefined : 's');
    assert.equal(body.threadId, path.endsWith('/execute') ? 'chat' : undefined);
    assert.equal(body.options.maxOutputTokens, 30);
    assert.equal(body.context, undefined);
    const frames = [];
    if (recorded) frames.push(['accepted', { sessionId: 's', threadId: 'main', runId: 'new' }]);
    frames.push(
      ['run.delta', { messages: [{ role: 'assistant', delta: { content: '好' } }] }],
      ['run.usage', { usage }],
      [
        'result',
        ok({
          ...result,
          ...(recorded ? { runId: 'new', threadId: 'main', status: 'completed' } : { finishReason: 'stop' }),
        }),
      ],
    );
    return events(frames);
  });
  const borrowed = { ...input, threadId: 'chat' };
  for (const [invoke, request] of [
    [sdk.agent.execute, borrowed],
    [sdk.agent.complete, raw],
    [sdk.agent.run, input],
  ]) {
    const order = [];
    const answer = await invoke(request, { onAccepted: (id) => order.push(id), onEvent: (e) => order.push(e.event) });
    assert.deepEqual(order, [...(invoke === sdk.agent.run ? ['new'] : []), 'run.delta', 'run.usage']);
    assert.equal(answer.text, '好');
    assert.deepEqual(answer.usage, usage);
  }
  assert.deepEqual(paths, ['/api/v1/agent/execute', '/api/v1/agent/complete', '/api/v1/sessions/s/threads/main/runs']);
  assert.deepEqual(borrowed, { ...input, threadId: 'chat' });
});

test('direct calls work without a thread and reject missing terminal events or reported errors', async (t) => {
  const { sdk } = fixture(null);
  const responses = [
    events([['run.delta', {}]]),
    events([['error', { success: false, errorCode: 'AGENT_TIMEOUT', errorMessage: 'timeout', data: null, usage }]]),
  ];
  t.mock.method(globalThis, 'fetch', async (path, init) => {
    assert.equal(path, '/api/v1/agent/execute');
    assert.equal(JSON.parse(init.body).sessionId, undefined);
    return responses.shift();
  });
  await assert.rejects(sdk.agent.run(input), /SESSION_UNAVAILABLE/);
  await assert.rejects(sdk.agent.execute({ ...input, modelConfigId: 'model' }), { errorCode: 'INVALID_RESPONSE' });
  await assert.rejects(sdk.agent.execute({ ...input, modelConfigId: 'model' }), {
    errorCode: 'AGENT_TIMEOUT',
    data: { usage },
  });
});

test('pending thread submissions exclude sends and release after rejection', async (t) => {
  const { sdk, host, lifetime } = fixture();
  const deferred = Promise.withResolvers();
  let requests = 0;
  t.mock.method(globalThis, 'fetch', async () =>
    ++requests === 1
      ? deferred.promise
      : events([
          ['accepted', { sessionId: 's', threadId: 'main', runId: 'second' }],
          ['result', ok({ runId: 'second', threadId: 'main' })],
        ]),
  );
  const first = sdk.agent.run(input);
  const send = () => host.dispatch('agent.run', { request: { input: 'continue' } }, lifetime.signal);
  await assert.rejects(send(), /SESSION_NOT_IDLE/);
  deferred.reject(Error('lost connection'));
  await assert.rejects(first);
  assert.deepEqual(await send(), { runId: 'second', threadId: 'main' });
  assert.equal(requests, 2);
});

test('run data binds caller and key while preserving JSON null and rejecting caller-supplied namespaces', async (t) => {
  const { sdk, keys, host, lifetime } = fixture();
  const paths = [];
  const key = { runId: 'source', key: 'choice' };
  t.mock.method(globalThis, 'fetch', async (path, init) => {
    paths.push(path);
    const body = JSON.parse(init.body);
    assert.deepEqual(body.binding, { kind: 'world', componentId: 'Card', worldId: 'world' });
    assert.equal(body.sessionId, undefined);
    assert.equal(body.key, 'choice');
    if (path.endsWith('/set')) assert.equal(body.value, null);
    return Response.json(ok({ key: 'choice', value: null, version: 2 }));
  });
  await sdk.session.runData.set({ ...key, value: null, version: 1 });
  assert.equal((await sdk.session.runData.get(key)).value, null);
  await sdk.session.runData.delete({ ...key, version: 2 });
  await assert.rejects(sdk.session.runData.get({ ...key, namespace: 'platform:sr' }), /INVALID_REQUEST/);
  await assert.rejects(sdk.session.runData.set({ ...key, value: { x: undefined } }), /INVALID_REQUEST/);
  await assert.rejects(
    host.dispatch('capabilities.runAgent', { scope: keys.Card, request: {} }, lifetime.signal),
    /API_NOT_ALLOWED/,
  );
  assert.deepEqual(
    paths,
    ['set', 'get', 'delete'].map((action) => '/api/v1/sessions/s/threads/main/runs/source/data/' + action),
  );
});

test('port callbacks stay local, receive progress once and stop after cancellation', async () => {
  const bridge = new StageBridge();
  const messages = [];
  bridge.connect({ postMessage: (m) => messages.push(structuredClone(m)), close() {} });
  const { signal } = new AbortController();
  const sdk = createBindings(bridge.command, 'scope');
  const seen = [];
  const task = sdk.agent.run(input, { signal, onAccepted: (id) => seen.push(id), onEvent: (e) => seen.push(e.event) });
  const [{ id }] = messages;
  bridge.receive({ type: 'accepted', id, data: 'id' });
  bridge.receive({ type: 'progress', id, data: { event: 'run.tool' } });
  bridge.receive({ type: 'response', id, data: { runId: 'id' } });
  assert.deepEqual(await task, { runId: 'id' });
  const control = new AbortController();
  const active = sdk.agent.execute(input, { signal: control.signal, onEvent: (e) => seen.push(e.event) });
  control.abort();
  await assert.rejects(active, { name: 'AbortError' });
  bridge.receive({ type: 'progress', id: messages[1].id, data: { event: 'run.usage' } });
  assert.deepEqual(seen, ['id', 'run.tool']);
  assert.equal(messages.at(-1).type, 'cancel');
  bridge.disconnect();
});

test('execution rejects unregistered message controls before crossing the bridge and validates again at the Host', async (t) => {
  const { host, keys, lifetime } = fixture();
  const bound = createBindings(() => assert.fail('invalid request crossed bridge'), keys.Card);
  const raw = {
    messages: [
      { role: 'system', content: '<%= value %>' },
      { role: 'user', content: '你好' },
    ],
  };
  const cases = [
    ['run', { ...input, threadId: '' }],
    ['execute', { input: 'hi' }],
    ['execute', { ...input, threadId: null }],
    ['run', { ...input, messages: [] }],
    ['complete', { ...raw, threadId: 'main' }],
    ['complete', { ...raw, input: 'hello' }],
    ['complete', { ...raw, agentId: 'narrative' }],
    ['complete', { messages: [] }],
    ['complete', { messages: [{ role: 'tool', content: 'abc' }] }],
    ['complete', { messages: [{ role: ['user'], content: 'abc' }] }],
    ['complete', { messages: [{ role: 'user', content: 'abc', id: 1 }] }],
  ];
  for (const method of ['run', 'execute', 'complete']) {
    for (const extra of [
      { context: {} },
      { source: 'main' },
      { definition: {} },
      { sessionId: 'elsewhere' },
      { options: { threadId: 'main' } },
      { options: { temperature: 3 } },
    ]) {
      cases.push([method, { ...(method === 'complete' ? raw : input), ...extra }]);
    }
  }
  t.mock.method(globalThis, 'fetch', () => assert.fail('invalid request reached server'));
  for (const [method, request] of cases) {
    await assert.rejects(bound.agent[method](request), /INVALID_/);
    await assert.rejects(host.dispatch('agent.' + method, { request, scope: keys.Card }, lifetime.signal), /INVALID_/);
  }
  const { sdk } = fixture(null);
  await assert.rejects(sdk.agent.execute(input), /INVALID_REQUEST/);
  await assert.rejects(sdk.agent.complete(raw), /INVALID_REQUEST/);
  await assert.rejects(sdk.agent.execute({ ...input, modelConfigId: 'm', threadId: 'main' }), /SESSION_UNAVAILABLE/);
});

test('a Session view scopes explicit thread operations, metadata, and history to stable local IDs', async (t) => {
  const { sdk } = fixture(),
    { threads, runs } = sdk.session;
  const prefix = '/api/v1/sessions/s/threads';
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (path, init) => {
    calls.push([init.method ?? 'GET', path, init.body && JSON.parse(init.body)]);
    if (path.includes('/runs?')) return Response.json(ok({ items: [{ id: 'last' }, { id: 'first' }] }));
    return Response.json(ok({ id: 'a/b' }));
  });
  const { id: threadId } = await threads.create({ id: 'a/b' });
  await threads.list({ limit: 2, cursor: 'page' });
  await threads.get('~foo');
  await threads.get('.');
  await threads.get('..');
  await sdk.session.usage({ threadId });
  assert.deepEqual((await runs.query({ threadId, limit: 2 })).items, [{ id: 'first' }, { id: 'last' }]);
  await runs.get('last', { threadId });
  await sdk.session.stop({ threadId, runId: 'last' });
  await threads.delete(threadId);
  await assert.rejects(threads.create({ id: 'chat', sessionId: 'other' }), /INVALID_REQUEST/);
  await assert.rejects(runs.query({ threadId: ' ' }), /INVALID_ID/);
  assert.deepEqual(calls, [
    ['POST', prefix, { id: 'a/b' }],
    ['GET', prefix + '?limit=2&cursor=page', undefined],
    ['GET', prefix + '/~~foo', undefined],
    ['GET', prefix + '/~.', undefined],
    ['GET', prefix + '/~..', undefined],
    ['GET', prefix + '/a%2Fb/usage', undefined],
    ['GET', prefix + '/a%2Fb/runs?limit=2', undefined],
    ['GET', prefix + '/a%2Fb/runs/last', undefined],
    ['POST', prefix + '/a%2Fb/runs/last/stop', {}],
    ['DELETE', prefix + '/a%2Fb', undefined],
  ]);
});

test('only formal submissions reserve a thread and mark the session busy', async () => {
  const lifetime = new AbortController();
  const scopes = new ComponentScopes('world', lifetime.signal);
  const keys = scopes.bind({ code: { Card: '' }, errors: {} });
  const requests = [],
    busy = [];
  const host = sessionOperations(
    's',
    'world',
    (path, init, emit) => {
      const task = Promise.withResolvers();
      requests.push({ ...task, emit, path, request: JSON.parse(init.body) });
      return task.promise;
    },
    scopes,
    (value) => busy.push(value),
  );
  const { agent } = createBindings((method, args) => host.dispatch(method, args, lifetime.signal), keys.Card);
  const chat = agent.execute({ ...input, threadId: 'chat' });
  const parallel = agent.execute({ ...input, threadId: 'chat' });
  assert.deepEqual(busy, []);
  const formal = agent.run({ ...input, threadId: 'chat' });
  const main = agent.run({ input: 'main' });
  const read = agent.execute({ ...input, threadId: 'main' });
  const direct = agent.execute(input);
  const raw = agent.complete({ messages: [{ role: 'user', content: 'raw' }] });
  assert.equal(requests.length, 7);
  assert.deepEqual(busy, [true]);
  assert.deepEqual(requests.map(r => r.request.threadId), ['chat', 'chat', undefined, undefined, 'main', undefined, undefined]);
  assert.equal(requests[3].request.agentId, undefined);
  requests[0].reject(Error('cancelled'));
  await assert.rejects(chat, /cancelled/);
  await assert.rejects(agent.run({ ...input, threadId: 'chat' }), /SESSION_NOT_IDLE/);
  await assert.rejects(agent.run(input), /SESSION_NOT_IDLE/);
  for (const [index, threadId] of [[2, 'chat'], [3, 'main']]) {
    const receipt = { sessionId: 's', threadId, runId: 'run-' + threadId };
    requests[index].emit({ event: 'accepted', data: receipt });
    requests[index].resolve(receipt);
    await (index === 2 ? formal : main);
    assert.deepEqual(busy, index === 2 ? [true] : [true, false]);
  }
  for (const index of [1, 4, 5, 6]) requests[index].resolve({});
  await Promise.all([parallel, read, direct, raw]);
  assert.deepEqual(busy, [true, false]);
});

test('a completion subscriber can submit after acceptance before the previous POST finishes', async () => {
  const life = new AbortController();
  const scopes = new ComponentScopes('world', life.signal);
  const keys = scopes.bind({ code: { Card: '' }, errors: {} });
  const requests = [],
    busy = [];
  const host = sessionOperations(
    's',
    'world',
    (path, init, emit) => {
      const task = Promise.withResolvers();
      requests.push({ ...task, emit });
      return task.promise;
    },
    scopes,
    (value) => busy.push(value),
  );
  const { agent } = createBindings((method, args) => host.dispatch(method, args, life.signal), keys.Card);
  const first = agent.run(input);
  requests[0].emit({ event: 'accepted', data: { sessionId: 's', threadId: 'main', runId: 'a' } });
  const next = agent.run({ ...input, threadId: 'main' });
  assert.equal(requests.length, 2);
  requests[0].resolve({ runId: 'a', threadId: 'main' });
  await first;
  await assert.rejects(agent.run(input), /SESSION_NOT_IDLE/);
  requests[1].emit({ event: 'accepted', data: { sessionId: 's', threadId: 'main', runId: 'b' } });
  requests[1].resolve({ runId: 'b', threadId: 'main' });
  await next;
  assert.deepEqual(busy, [true, false]);
});

test('a receipt must identify this conversation and the final result must match its Run', async (t) => {
  const { sdk } = fixture();
  const receipt = { sessionId: 's', threadId: 'chat', runId: 'r' };
  const result = ['result', ok({ runId: 'r', threadId: 'chat' })];
  const responses = [
    [result],
    [['accepted', { ...receipt, sessionId: 'other' }], result],
    [['accepted', { ...receipt, threadId: 'main' }], result],
    [
      ['accepted', receipt],
      ['result', ok({ runId: 'other', threadId: 'chat' })],
    ],
    [['accepted', receipt], ['accepted', receipt], result],
  ];
  const calls = [];
  t.mock.method(globalThis, 'fetch', async () => events(responses.shift()));
  const invoke = () => sdk.agent.run({ ...input, threadId: 'chat' }, { onAccepted: (id) => calls.push(id) });
  for (let i = 0; i < 4; i++) await assert.rejects(invoke(), /INVALID_RESPONSE/);
  assert.deepEqual(calls, ['r']);
  await invoke();
  assert.deepEqual(calls, ['r', 'r']);
});
