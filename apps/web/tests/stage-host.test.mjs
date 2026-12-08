import test from 'node:test';
import assert from 'node:assert/strict';
import {sessionOperations} from '../src/stage-host/commands.ts';
import {SessionRuntime} from '../../../packages/sr-sdk/src/stage/runtime.ts';
const signal=new AbortController().signal;
test('bound proxy sends v15 identities, scopes, pagination and rejects unbound targets',async()=>{
  const calls=[];
  const host=sessionOperations('s','w',async(path,options)=>calls.push([path,options.body&&JSON.parse(options.body)]));
  await host.dispatch('state.query',{target:{scope:'run',runId:'a'},paths:[]},signal);
  await host.dispatch('composer.regenerate',{},signal);
  await host.dispatch('runs.query',{limit:1,cursor:'abc'},signal);
  assert.deepEqual(calls,[['v1/state/query',{scope:'run',sessionId:'s',runId:'a',paths:[]}],['v1/sessions/s/narrative/runs/regenerate',undefined],['v1/sessions/s/narrative/runs?limit=1&cursor=abc',undefined]]);
  for(const [name,data] of [['fetch',{}],['composer.regenerate',{runId:'old'}],['runs.query',{afterSeq:9}],['runs.get',{runId:'..'}],['state.query',{target:{scope:'global',worldId:'other'}}],['assist.stop',{requestId:'other'}]]){
    await assert.rejects(host.dispatch(name,data,signal));
  }
});
test('plugin reads bind the package and session and pass cancellation to HTTP', async () => {
  const allowed = 'acme/weather';
  const record = {runId:'r', dataVersion:1, data:null};
  const host = sessionOperations('s', 'world', async (path, options) => {
    assert.equal(path, 'v1/plugins/acme/weather/run-data/query');
    assert.deepEqual(JSON.parse(options.body), {sessionId:'s',runId:'r'});
    assert.equal(options.method, 'POST');
    return record;
  }, new Set([allowed]));
  const stage = new SessionRuntime((method, input, signal) => host.dispatch(method, input, signal));
  assert.deepEqual(await stage.pluginView(allowed).runData.getRecord('r'), record);
  await assert.rejects(stage.pluginView('other/package').runData.getRecord('r'), /API_NOT_ALLOWED/);
  await assert.rejects(host.dispatch('plugin.runData.getRecord', {pluginId:allowed,sessionId:'other',runId:'r'}, signal),
    /INVALID_REQUEST/);
  stage.close();
});
test('plugin KV routes use the bound package and session, with no implicit Run selection', async () => {
  const owner = 'acme/weather', calls = [];
  const ops = sessionOperations('session','world', async (path, options) => {
    calls.push([path,options.method,options.body]);
    if (path.includes('pattern=')) return {items:[],nextCursor:null};
    return options.method === 'PUT' ? {} : {value:false};
  },new Set([owner]));
  const runtime = new SessionRuntime((method,input) => ops.dispatch(method,input,signal));
  const plugin = runtime.pluginView(owner);
  await plugin.kv.set('a/b', null);
  assert.equal(await plugin.kv.get('a/b'), false);
  assert.deepEqual(await plugin.kv.list('a/*'),{items:[],nextCursor:null});
  await plugin.kv.delete('a/b');
  assert.deepEqual(calls,[
    ['v1/plugins/acme/weather/kv?sessionId=session','PUT','{"key":"a/b","value":null}'],
    ['v1/plugins/acme/weather/kv?sessionId=session&key=a%2Fb',undefined,undefined],
    ['v1/plugins/acme/weather/kv?sessionId=session&pattern=a%2F*',undefined,undefined],
    ['v1/plugins/acme/weather/kv?sessionId=session&key=a%2Fb','DELETE',undefined],
  ]);
  await assert.rejects(plugin.runData.getRecord(),/INVALID_REQUEST/);
  await assert.rejects(runtime.pluginView('other/plugin').kv.get('a/b'),/API_NOT_ALLOWED/);
  runtime.close();
});
const page={items:[],activeRunId:null,hasMore:false,nextCursor:null,tipEntryId:'a0'};
test('regenerate sends one bodyless POST even when the displayed run is older', async () => {
  const calls = [];
  const host = sessionOperations('s', 'w', async (path, options) => {
    calls.push([path, options.method, options.body]);
    if (options.method === 'POST') {
      return {runId:'newer', assistantEntryId:'retry', userEntryId:'u2', tipEntryId:'u2'};
    }
    return {...page, items:[{id:'older', status:'completed', messages:[{id:'u1',role:'user'}]}]};
  });
  const runtime = new SessionRuntime((method, input) => host.dispatch(method, input, signal));
  runtime.connection(true);
  await new Promise(setImmediate);
  assert.equal(runtime.canRegenerate, true);
  calls.length = 0;
  await runtime.regenerate();
  assert.deepEqual(calls, [['v1/sessions/s/narrative/runs/regenerate', 'POST', undefined]]);
  assert.deepEqual(runtime.active, {runId:'newer',assistantEntryId:'retry'});
  runtime.close();
});
test('session calibrates without components, preserves raw events and ignores stale acceptance after settlement',async()=>{
  const pending=[],calls=[];
  const runtime=new SessionRuntime(async(name,data)=>{calls.push([name,data]);return new Promise(resolve=>pending.push(resolve));});
  runtime.connection(true);pending.shift()(page);await new Promise(setImmediate);
  assert.equal(runtime.status,'idle');
  const received=[];
  runtime.events.subscribe(['run.stopped','future.event'],e=>{received.push(e);});
  const send=runtime.send('继续');
  const data={runId:'r',assistantEntryId:'a',tipEntryId:'u',messages:[{id:'u',role:'user'}],userEntryId:'u'};
  runtime.accept({event:'run.created',data});
  runtime.accept({event:'run.stopped',data:{...data,stop_reason:'summary_failed',tipEntryId:'summary',savedMessageIds:['u']}});
  pending.shift()(data);await send;
  assert.equal(runtime.status,'idle');assert.equal(runtime.tip,'summary');
  assert.equal(runtime.latestRunId, 'r');
  const event={event:'future.event',data:{nested:{opaque:true}}};runtime.accept(event);
  assert.deepEqual(received.at(-1),event);assert.equal(received[0].data.stop_reason,'summary_failed');
  runtime.connection(false);assert.equal(runtime.status,'unknown');runtime.connection(true);pending.shift()(page);await new Promise(setImmediate);
  assert.deepEqual(calls.map(pair=>pair[0]),['runs.query','session.send','runs.query']);
  runtime.close();
});
test('latest Run follows calibration, live admission and regeneration across reconnects', async () => {
  const pending = [];
  const runtime = new SessionRuntime(() => new Promise(resolve => pending.push(resolve)));
  const snapshots = [];
  runtime.watch(() => snapshots.push([runtime.status, runtime.latestRunId]));
  function created(runId, assistantEntryId) {
    runtime.accept({event: 'run.created', data: {runId, assistantEntryId, messages: [{id: 'u'}], tipEntryId: 'u'}});
  }
  const snapshot = id => ({...page, items: [{id, status: 'completed', messages: []}]});

  runtime.connection(true);
  pending.shift()(snapshot('opening'));
  await new Promise(setImmediate);
  assert.deepEqual(snapshots.at(-1), ['idle', 'opening']);

  runtime.connection(false);
  assert.deepEqual(snapshots.at(-1), ['unknown', null]);
  runtime.connection(true);
  created('new', 'a');
  pending.shift()(snapshot('opening'));
  await new Promise(setImmediate);
  assert.deepEqual(snapshots.at(-1), ['generating', 'new']);
  runtime.accept({event: 'run.completed', data: {runId: 'new', assistantEntryId: 'a'}});
  assert.deepEqual(snapshots.at(-1), ['idle', 'new']);
  created('new', 'retry');
  assert.deepEqual(snapshots.at(-1), ['generating', 'new']);
  runtime.accept({event: 'run.stopped', data: {runId: 'new', assistantEntryId: 'retry'}});
  assert.deepEqual(snapshots.at(-1), ['idle', 'new']);

  // A fresh snapshot can change only the ID, without changing the session status.
  const calibration = runtime.calibrate();
  pending.shift()(snapshot('latest'));
  await calibration;
  assert.deepEqual(snapshots.at(-1), ['idle', 'latest']);
  runtime.close();
});
test('reply assist reaches the server without a capability flag and preserves the draft on rejection', async()=>{
  const calls=[];
  const ops=sessionOperations('s','w',async(path,options)=>{
    calls.push([path,JSON.parse(options.body)]);
    throw Error('REPLY_ASSIST_NOT_CONFIGURED');
  });
  const runtime=new SessionRuntime((method,input)=>ops.dispatch(method,input,signal));
  await runtime.setDraft('原稿');
  await assert.rejects(runtime.startAssist('request-1'),/REPLY_ASSIST_NOT_CONFIGURED/);
  assert.deepEqual(calls,[['v1/sessions/s/reply-assist',{requestId:'request-1',draftText:'原稿'}]]);
  assert.equal(runtime.draft,'原稿');
  assert.equal(runtime.assistId,null);
  runtime.close();
});
test('wrong assist request cannot write draft and readonly history retains exact stopped reasons',async()=>{
  const run={id:'r',assistantEntryId:'a',status:'stopped',stopReason:'output_limit_reached',messages:[{id:'a',role:'assistant',status:'partial',reasoning_content:'想'}]};
  const runtime=new SessionRuntime(async(name)=>name==='runs.get'?run:{...page,items:[run]});
  assert.deepEqual((await runtime.runs.query({limit:1})).items[0],await runtime.runs.get('r'));
  await runtime.setDraft('原稿');runtime.assistId='mine';
  runtime.accept({event:'reply_assist.completed',data:{requestId:'other',snapshot:{content:'外部'}}});
  assert.equal(runtime.draft,'原稿');assert.deepEqual(await runtime.setDraft('覆盖'),{ok:false,reason:'assist_active'});
  runtime.accept({event:'reply_assist.completed',data:{requestId:'mine',snapshot:{content:'定稿'}}});
  assert.equal(runtime.draft,'定稿');runtime.close();assert.deepEqual(await runtime.setDraft(''),{ok:false,reason:'session_closed'});
});

test('state writes preserve JSON values and reject values that HTTP would silently change', async()=>{
  const writes=[];
  const ops=sessionOperations('s','w',async(_,options)=>writes.push(JSON.parse(options.body)));
  const write=value=>ops.dispatch('state.update',{target:{scope:'session'},updates:[{path:'story',value}]},signal);
  await write({scene:[0,false,null]});
  for(const invalid of [NaN,undefined,new Map(),new Date(0)])await assert.rejects(write(invalid),/INVALID_REQUEST/);
  assert.deepEqual(writes,[{sessionId:'s',scope:'session',updates:[{path:'story',value:{scene:[0,false,null]}}]}]);
});

test('plugin subscriptions match the origin once and preserve the business name',()=>{
  const runtime=new SessionRuntime(async()=>{});
  const names=[], exact=[];
  const off=runtime.events.subscribe(['plugin:*','plugin:sillyrealms/action-suggestions'],e=>names.push([e.event,e.data.name]));
  runtime.events.subscribe(['plugin:sillyrealms/action-suggestions'],e=>exact.push(e.data.name));
  const event='plugin:sillyrealms/action-suggestions';
  runtime.accept({event,data:{name:'actions.ready'}});
  runtime.accept({event:'plugin:acme/test',data:{name:'actions.ready'}});
  runtime.accept({event:'plugin.runData.committed',data:{}});
  off();
  runtime.accept({event,data:{name:'another'}});
  assert.deepEqual(names,[[event,'actions.ready'],['plugin:acme/test','actions.ready']]);
  assert.deepEqual(exact,['actions.ready','another']);
  assert.throws(()=>runtime.events.subscribe(['plugin:acme/*'],()=>{}));
});

test('speech returns only audio to its caller and cancels an unfinished read',async t=>{
  const {deliverSpeech}=await import('../src/stage-host/tts.ts');
  const bytes=Uint8Array.of(1,2,3), headers={'Content-Type':'audio/mpeg','X-SR-Audio-Format':'mp3','X-SR-Source-Mode':'sync'};
  let cancelled=false;
  t.mock.method(globalThis,'fetch',async (url,init)=>{
    assert.equal(url,'/api/v1/capabilities/tts/synthesize');
    assert.equal(JSON.parse(init.body).modelConfigId,'voice');
    assert.equal(JSON.parse(init.body).input,'小禾');
    return new Response(new ReadableStream({
      start(c){c.enqueue(bytes);if(JSON.parse(init.body).option.mode!=='stream')c.close();},
      cancel(){cancelled=true;},
    }),{headers});
  });
  let done;
  const {stageSpeech}=await import('../../../packages/sr-sdk/src/stage/speech.ts');
  const tts=stageSpeech((method,input)=>new Promise((resolve,reject)=>{
    assert.equal(method,'tts.synthesize');
    done=deliverSpeech(input,new AbortController(),(value,transfer=[])=>resolve(structuredClone(value,{transfer})));
    done.catch(reject);
  }));
  const sync=await tts.synthesize('voice','小禾');
  assert.deepEqual(new Uint8Array(await sync.audio.arrayBuffer()),bytes);
  const stop=new AbortController(), streamed=await tts.synthesize('voice','小禾',{mode:'stream',signal:stop.signal});
  assert.equal(streamed.sourceMode,'sync');
  const reader=streamed.audio.getReader();
  assert.deepEqual((await reader.read()).value,bytes);
  const next=reader.read();
  stop.abort();
  await assert.rejects(next,{name:'AbortError'});
  await done;
  assert.equal(cancelled,true);
});

test('a sessionless settings frame lists exact speech models and exposes only component fields', async () => {
  const requests = [];
  const config = {id:'one', name:'Voice', providerId:'a', modelId:'shared', taskTags:['text-to-speech'], credentialStatus:'configured'};
  const spec = {inputKinds:['text']};
  const host = sessionOperations(null,null,async path => {
    requests.push(path);
    if (path === 'v1/providers/models') return {items:[
      {providerId:'b',models:[{modelId:'shared',tts:{}}]},
      {providerId:'a',models:[{modelId:'shared',tts:spec}]},
    ]};
    return {items:[config],hasMore:false,nextCursor:null};
  });
  const {createCapabilities} = await import('../../../packages/sr-sdk/src/stage/capabilities.ts');
  const capabilities = createCapabilities((method,data) => host.dispatch(method,data,signal),
    () => { throw Error('unexpected synthesis'); });
  const query = {task:'text-to-speech',limit:2};
  const result = await capabilities.models.list(query);
  assert.deepEqual(result.items,[{id:'one',name:'Voice',providerId:'a',modelId:'shared',taskTags:['text-to-speech'],tts:spec}]);
  await capabilities.models.list(query);
  assert.equal(requests.filter(path => path === 'v1/providers/models').length,1);
  assert.ok(requests.includes('v1/api-model-configs?task=text-to-speech&limit=2'));
});
