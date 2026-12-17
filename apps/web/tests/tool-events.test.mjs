import assert from 'node:assert/strict';
import test from 'node:test';
import {SessionChannel} from '../src/transport/session-events.ts';
test('host and stage receive the same tool and world events without activation state',async t=>{
  const channel = new SessionChannel('s');
  const host = [], stage = [];
  channel.subscribe(e => host.push(e));
  channel.subscribe(e => stage.push(e));
  const names = ['run.tool', 'world.updated', 'future.event'];
  t.mock.method(globalThis, 'fetch', async () => new Response(names.map(name => 'event: '+name+'\ndata: {"sessionId":"s"}\n\n').join(''),
    { headers: { 'content-type': 'text/event-stream' } }));
  try {
    await channel.open();
    assert.deepEqual(host.map(e => e.event), names);
    assert.deepEqual(stage, host);
  } finally { channel.close(); }
});
