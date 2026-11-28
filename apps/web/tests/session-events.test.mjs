import test from 'node:test';
import assert from 'node:assert/strict';
import {readSessionEvents} from '../src/transport/session-events.ts';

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
