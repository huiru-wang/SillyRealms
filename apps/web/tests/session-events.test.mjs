import test from 'node:test';
import assert from 'node:assert/strict';
import {readSessionEvents, SessionChannel} from '../src/transport/session-events.ts';

test('SSE preserves arbitrary names, nested fields, tools, multiline JSON and split UTF-8',async()=>{
  const data={future:{text:'雾港',tools:[{index:0,arguments:'{'}]}};
  const bytes=new TextEncoder().encode(': connected\r\n\r\nevent: future.scene\r\ndata: '+JSON.stringify(data)+'\r\n\r\nevent: run.delta\ndata: {\ndata: "new":true}\n\n');
  const received=[];
  await readSessionEvents(new ReadableStream({start(c){for(const byte of bytes)c.enqueue(Uint8Array.of(byte));c.close();}}),e=>received.push(e));
  assert.deepEqual(received,[{event:'future.scene',data},{event:'run.delta',data:{new:true}}]);
});

test('large final snapshots survive CR-only framing and independent stream chunks', async () => {
  const data = {messages:[{snapshot:{content:'正文'.repeat(150000)}}]};
  const bytes = new TextEncoder().encode('event: run.delta\rdata: ' + JSON.stringify(data) + '\r\r');
  const received = [];
  await readSessionEvents(new ReadableStream({start(controller) {
    for (let i = 0; i < bytes.length; i += 8191) controller.enqueue(bytes.subarray(i, i + 8191));
    controller.close();
  }}), event => received.push(event));
  assert.deepEqual(received, [{event:'run.delta', data}]);
});

test('host and a late frame share calibration until a new Run event',async t=>{
  const channel=new SessionChannel('calibrate');
  let reads=0, stream;
  t.mock.method(globalThis,'fetch',async path=>{
    if(path.endsWith('/events')) return new Response(new ReadableStream({start(controller){stream=controller;}}),
      {headers:{'content-type':'text/event-stream'}});
    assert.ok(path.endsWith('/narrative/runs?limit=1'));
    return Response.json({success:true,errorCode:null,errorMessage:'',data:{items:[],tipEntryId:String(++reads)}});
  });
  const ready=Promise.withResolvers();
  channel.watch(()=>{if(channel.connected)ready.resolve()});
  const closed=channel.open();
  try {
    await ready.promise;
    const first=channel.calibrate();
    assert.equal(first,channel.calibrate());
    await first;
    assert.equal(await channel.calibrate(),await first);
    const received=Promise.withResolvers();
    channel.subscribe(received.resolve);
    stream.enqueue(new TextEncoder().encode('event: run.created\ndata: {}\n\n'));
    await received.promise;
    assert.equal((await channel.calibrate()).tipEntryId,'2');
    assert.equal(reads,2);
  } finally { channel.close();stream?.close();await closed; }
});
