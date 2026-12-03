import assert from 'node:assert/strict';
import test from 'node:test';
import { conditionLines, readContextActivation } from '../src/features/sessions/context-activation.ts';
import { contextActivationEvent, SessionChannel } from '../src/transport/session-events.ts';

test('keeps author conditions visible', () => {
  assert.deepEqual(conditionLines({ mode: 'always', when: 'true' }, k => k, 'en'), [
    { label: 'worlds:originalExpression', detail: 'true' },
  ]);
  assert.deepEqual(conditionLines({ mode: 'on_mention', enabled: false, keywords: ['port'], excludeKeywords: ['dream'], when: 'false' },
    k => k, 'en'), [
    { label: 'worlds:disabled' }, { label: 'activationAny', detail: 'port' },
    { label: 'activationExclude', detail: 'dream' }, { label: 'worlds:originalExpression', detail: 'false' },
  ]);
});

test('ignores late reads and keeps the last successful value on a refresh error', async t => {
  const pending = [];
  t.mock.method(globalThis, 'fetch', (url, init) => {
    assert.equal(init.cache, 'no-store');
    assert.match(url, /\/context-activation$/);
    return new Promise(resolve => pending.push(resolve));
  });
  const seen = [], errors = [];
  const read = signal => readContextActivation('session', signal, value => seen.push(value), () => errors.push(true));
  const response = contextActivation => Response.json({ success: true, errorCode: null, errorMessage: '', data: { contextActivation } });
  const old = new AbortController(), first = read(old.signal);
  old.abort();
  const current = new AbortController(), second = read(current.signal);
  const empty = { characters: [], lorebook: [] };
  pending[1](response(empty));
  await second;
  pending[0](response(null));
  await first;
  const retry = read(current.signal);
  pending[2](new Response('', {status: 503}));
  await retry;
  assert.deepEqual(seen, [empty]);
  assert.deepEqual(errors, [true]);
});

test('only the platform receives context activation invalidations from the session stream', async t => {
  const channel = new SessionChannel('s');
  const host = [], stage = [];
  channel.subscribe(e => host.push(e));
  channel.subscribeStage(e => stage.push(e));
  const names = [contextActivationEvent, 'world.updated', 'future.event'];
  t.mock.method(globalThis, 'fetch', async () => new Response(names.map(name => 'event: '+name+'\ndata: {"sessionId":"s"}\n\n').join(''),
    { headers: { 'content-type': 'text/event-stream' } }));
  try {
    await channel.open();
    assert.deepEqual(host.map(e => e.event), names);
    assert.deepEqual(stage, host.slice(1));
  } finally { channel.close(); }
});
