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
    assert.ok(path.endsWith('/runs?limit=1'));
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
    stream.enqueue(new TextEncoder().encode('event: run.created\ndata: {"threadId":"main"}\n\n'));
    await received.promise;
    assert.equal((await channel.calibrate()).tipEntryId,'2');
    assert.equal(reads,2);
  } finally { channel.close();stream?.close();await closed; }
});

test('one session detail reader handles late responses, configuration changes, failures and reconnects', async t => {
  const {SessionDetails} = await import('../src/features/sessions/session-details.ts');
  const pending=[];
  t.mock.method(globalThis,'fetch',async (path,init)=>{
    const response=Promise.withResolvers();
    pending.push({path,signal:init.signal,resolve:response.resolve});
    return response.promise;
  });
  const snapshot=(id,revision=1)=>({
    agentId:id,openingId:'opening',apiModelConfigId:'model',thinkingLevel:null,fontSize:15+revision,
  });
  const stage={
    world:{id:'w',specVersion:'0.8',contentKey:'k',ui:null},
    deployment:{stage:{origin:'https://stage.example',entryPath:'/frame.html'},debug:false}
  };
  const reply=(request,runtimeConfig,extra={})=>request.resolve(Response.json({
    success:true,errorCode:null,errorMessage:'',data:{item:{id:'s',worldId:'w',updatedAt:1,runtimeConfig},...extra}
  }));
  const seen=[],errors=[];
  const details=new SessionDetails('s',item=>seen.push(item),error=>errors.push(error));
  const initial=details.loadStage(new AbortController().signal);
  assert.ok(pending[0].path.endsWith('/sessions/s?include=stage'));
  details.connection(true);
  assert.ok(pending[1].path.endsWith('/sessions/s'));
  const latest=details.refresh();
  assert.ok(pending[1].signal.aborted);
  reply(pending[2],snapshot('b',2));
  await latest;
  reply(pending[0],snapshot('a'),{stage});
  reply(pending[1],snapshot('a'));
  assert.deepEqual(await initial,stage);
  assert.deepEqual(details.current,snapshot('b',2));
  assert.equal(seen.length,1);
  const read=async config=>{
    const task=details.refresh();
    reply(pending.at(-1),config);
    await task;
  };
  const previous=details.current;
  await read(snapshot('b',2));
  assert.equal(details.current,previous);
  await read(snapshot('b',3));
  assert.equal(details.current.fontSize,18);
  await read({...snapshot('b',4),agentId:'   '});
  assert.equal(details.current,null);
  assert.match(errors.at(-1),/INVALID_RESPONSE/);
  await read(snapshot('c'));
  assert.equal(details.current.agentId,'c');
  details.connection(false);
  assert.equal(details.current,null);
  details.connection(true);
  const reload=details.loadStage(new AbortController().signal);
  reply(pending.at(-1),snapshot('c',2),{stage});
  await reload;
  assert.deepEqual(details.current,snapshot('c',2));
  details.close();
  assert.equal(details.current,null);
});

test('one channel forwards all conversations while main state, calibration, and component lifetimes stay independent',async t=>{
  const {SessionRuntime}=await import('../../../packages/sr-sdk/src/stage/runtime.ts');
  const channel=new SessionChannel('s'),controller=new AbortController();
  const calls=[],seen=[],runtime=new SessionRuntime(async()=>({items:[]}));
  let stream;
  t.mock.method(globalThis,'fetch',async path=>{
    calls.push(path);
    if(path.endsWith('/events'))return new Response(new ReadableStream({start(c){stream=c;}}),
      {headers:{'content-type':'text/event-stream'}});
    return Response.json({success:true,errorCode:null,errorMessage:'',data:{items:[]}});
  });
  const ready=Promise.withResolvers();
  channel.watch(()=>ready.resolve());
  channel.subscribe(event=>runtime.accept(event));
  const opened=channel.open();
  try {
    await ready.promise;
    await channel.calibrate();
    runtime.connection(true);
    await new Promise(setImmediate);
    const view=runtime.session(runtime.command,'card',()=>controller.signal);
    view.events.subscribe(['run.created','run.completed'],event=>seen.push(event.data));
    const send=async(event,threadId,runId)=>{
      stream.enqueue(new TextEncoder().encode('event: '+event+'\ndata: '+JSON.stringify({threadId,runId})+'\n\n'));
      await new Promise(setImmediate);
    };
    await send('run.created','chat','a');
    assert.equal(runtime.status,'idle');
    await channel.calibrate();
    await send('run.created','main','b');
    await send('run.completed','chat','a');
    assert.equal(runtime.status,'generating');
    assert.equal(runtime.latestRunId,'b');
    controller.abort();
    await send('run.completed','main','b');
    assert.equal(runtime.status,'idle');
    assert.deepEqual(seen,[{threadId:'chat',runId:'a'},{threadId:'main',runId:'b'},{threadId:'chat',runId:'a'}]);
    assert.deepEqual(calls,['/api/v1/sessions/s/events','/api/v1/sessions/s/threads/main/runs?limit=1']);
  }finally{runtime.close();channel.close();stream?.close();await opened;}
});
