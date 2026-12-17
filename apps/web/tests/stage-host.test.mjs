import { mergeTool } from '../../../packages/sr-sdk/src/stage/merge-tool.ts';
import {fileURLToPath} from 'node:url';
import {chrome, runBrowserFixture} from './browser-fixture.mjs';
import { mergeOutput } from '../../../packages/sr-sdk/src/stage/merge-output.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {sessionOperations} from '../src/stage-host/commands.ts';
import {SessionRuntime} from '../../../packages/sr-sdk/src/stage/runtime.ts';
const signal=new AbortController().signal;

test('tool snapshots tolerate reordering, stale starts and IDs reused by later messages',()=>{
  const original={items:[{id:'r',messages:[{id:'u'}],tools:[],finishedAt:null}]};
  const a={assistantEntryId:'first',assistantSeq:2,afterMessageId:'u',order:0,toolCallId:'x',status:'running'};
  const b={...a,order:1,toolCallId:'y',status:'failed',resultEntryId:'ry'};
  const update=(page,tool)=>mergeTool(page,{data:{runId:'r',tool}});
  const ordered=update(update(original,b),a);
  const complete={...a,status:'success',resultEntryId:'rx'};
  const saved=update(ordered,complete);
  assert.equal(update(saved,a),saved);
  assert.equal(update(saved,complete),saved);
  assert.equal(update(saved,{...complete,resultEntryId:'conflict'}),undefined);
  assert.equal(update(saved,{...a,afterMessageId:'gap'}),undefined);
  const later={...a,assistantEntryId:'second',assistantSeq:5};
  assert.deepEqual(update(saved,later).items[0].tools,[complete,b,later]);
  assert.equal(saved.items[0].messages,original.items[0].messages);
});
test('bound proxy sends v15 identities, scopes, pagination and rejects unbound targets',async()=>{
  const calls=[];
  const host=sessionOperations('s','w',async(path,options)=>calls.push([path,options.body&&JSON.parse(options.body)]));
  await host.dispatch('state.query',{target:{scope:'session'},paths:[]},signal);
  await host.dispatch('runs.stop',{runId:'r'},signal);
  await host.dispatch('runs.query',{limit:1,cursor:'abc'},signal);
  assert.deepEqual(calls,[['v1/state/query',{scope:'session',sessionId:'s',paths:[]}],['v1/sessions/s/threads/main/runs/r/stop',{}],['v1/sessions/s/threads/main/runs?limit=1&cursor=abc',undefined]]);
  for(const [name,data] of [['fetch',{}],['composer.regenerate',{runId:'old'}],['runs.query',{afterSeq:9}],['runs.get',{runId:'..'}],['state.query',{target:{scope:'global',worldId:'other'}}],['assist.stop',{requestId:'other'}]]){
    await assert.rejects(host.dispatch(name,data,signal));
  }
});
const page={items:[],activeRunId:null,hasMore:false,nextCursor:null,tipEntryId:'a0'};
test('session calibrates without components, preserves raw events and ignores stale acceptance after settlement',async()=>{
  const pending=[],calls=[];
  const runtime=new SessionRuntime(async(name,data,_,accept)=>{calls.push([name,data]);return new Promise(resolve=>pending.push(value=>{accept?.(value.runId);resolve(value)}));});
  runtime.connection(true);pending.shift()(page);await new Promise(setImmediate);
  assert.equal(runtime.status,'idle');
  const received=[];
  runtime.events.subscribe(['run.stopped','future.event'],e=>{received.push(e);});
  const send=runtime.submitMain('继续',()=>{});
  await assert.rejects(runtime.submitMain('继续',()=>{}),/SESSION_NOT_IDLE/);
  assert.equal(pending.length,1);
  const data={threadId:'main',runId:'r',tipEntryId:'u',messages:[{id:'u',role:'user'}],userEntryId:'u'};
  runtime.accept({event:'run.created',data});
  runtime.accept({event:'run.stopped',data:{...data,stop_reason:'summary_failed',tipEntryId:'summary',savedMessageIds:['u']}});
  pending.shift()(data);await send;
  assert.equal(runtime.status,'idle');
  assert.equal(runtime.latestRunId, 'r');
  const event={event:'future.event',data:{nested:{opaque:true}}};runtime.accept(event);
  assert.deepEqual(received.at(-1),event);assert.equal(received[0].data.stop_reason,'summary_failed');
  runtime.connection(false);assert.equal(runtime.status,'unknown');runtime.connection(true);pending.shift()(page);await new Promise(setImmediate);
  assert.deepEqual(calls.map(pair=>pair[0]),['runs.query','agent.run','runs.query']);
  runtime.close();
});
test('latest Run follows calibration, consecutive runs across reconnects', async () => {
  const pending = [];
  const runtime = new SessionRuntime(() => new Promise(resolve => pending.push(resolve)));
  const snapshots = [];
  runtime.watch(() => snapshots.push([runtime.status, runtime.latestRunId]));
  function created(runId) {
    runtime.accept({event: 'run.created', data: {threadId:'main',runId, messages: [{id: 'u'}], tipEntryId: 'u'}});
  }
  const snapshot = id => ({...page, items: [{id, status: 'completed', messages: []}]});

  runtime.connection(true);
  pending.shift()(snapshot('opening'));
  await new Promise(setImmediate);
  assert.deepEqual(snapshots.at(-1), ['idle', 'opening']);

  runtime.connection(false);
  assert.deepEqual(snapshots.at(-1), ['unknown', null]);
  runtime.connection(true);
  created('new');
  pending.shift()(snapshot('opening'));
  await new Promise(setImmediate);
  assert.deepEqual(snapshots.at(-1), ['generating', 'new']);
  runtime.accept({event: 'run.completed', data: {threadId:'main',runId: 'new'}});
  assert.deepEqual(snapshots.at(-1), ['idle', 'new']);
  created('next');
  assert.deepEqual(snapshots.at(-1), ['generating', 'next']);
  runtime.accept({event: 'run.stopped', data: {threadId:'main',runId: 'next'}});
  assert.deepEqual(snapshots.at(-1), ['idle', 'next']);

  // A fresh snapshot can change only the ID, without changing the session status.
  const calibration = runtime.calibrate();
  pending.shift()(snapshot('latest'));
  await calibration;
  assert.deepEqual(snapshots.at(-1), ['idle', 'latest']);
  runtime.close();
});
test('composer predictions survive edits within a turn and never replace a draft',async()=>{
  const runtime=new SessionRuntime(async()=>page);
  runtime.connection(true);
  await new Promise(setImmediate);
  for(const text of ['', '  ', 'a\nb','/suggest','x'.repeat(100001),42]) {
    runtime.offerComposerPrediction(text);
    assert.equal(runtime.prediction,null);
  }
  const withdraw=runtime.offerComposerPrediction('same');
  const current=runtime.offerComposerPrediction('same');
  withdraw();
  assert.equal(runtime.prediction.text,'same');
  assert.equal(runtime.draftRevision,0);
  current();
  assert.equal(runtime.prediction,null);
  const first=runtime.offerComposerPrediction('one');
  await runtime.setDraft('mine');
  assert.equal(runtime.prediction.text,'one');
  runtime.offerComposerPrediction('two');
  first();
  assert.equal(runtime.prediction.text,'two');
  assert.equal(runtime.draft,'mine');
  runtime.edit('');
  assert.equal(runtime.prediction.text,'two');
  runtime.accept({event:'run.created',data:{threadId:'main',runId:'r'}});
  runtime.offerComposerPrediction('busy');
  assert.equal(runtime.prediction,null);
  runtime.accept({event:'run.completed',data:{threadId:'main',runId:'r'}});
  runtime.offerComposerPrediction('three');
  await runtime.calibrate();
  assert.equal(runtime.prediction,null,'calibration moved to a different turn');
  runtime.offerComposerPrediction('four');
  runtime.connection(false);
  assert.equal(runtime.prediction,null);
  runtime.close();
  runtime.offerComposerPrediction('closed');
  assert.equal(runtime.prediction,null);
});
test('readonly history retains exact stopped reasons',async()=>{
  const run={id:'r',status:'stopped',stopReason:'output_limit_reached',messages:[{id:'a',role:'assistant',status:'partial',content:'部分正文',timestamp:1}]};
  const runtime=new SessionRuntime(async(name)=>name==='runs.get'?run:{...page,items:[run]});
  assert.deepEqual((await runtime.session().runs.query({limit:1})).items[0],await runtime.session().runs.get('r'));
  runtime.close();assert.deepEqual(await runtime.setDraft(''),{ok:false,reason:'session_closed'});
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
  const off=runtime.events.subscribe(['plugin:*','plugin:acme/weather'],e=>names.push([e.event,e.data.name]));
  runtime.events.subscribe(['plugin:acme/weather'],e=>exact.push(e.data.name));
  const event='plugin:acme/weather';
  runtime.accept({event,data:{name:'weather.ready'}});
  runtime.accept({event:'plugin:acme/test',data:{name:'weather.ready'}});
  runtime.accept({event:'other.event',data:{}});
  off();
  runtime.accept({event,data:{name:'another'}});
  assert.deepEqual(names,[[event,'weather.ready'],['plugin:acme/test','weather.ready']]);
  assert.deepEqual(exact,['weather.ready','another']);
  assert.throws(()=>runtime.events.subscribe(['plugin:acme/*'],()=>{}));
});

test('a sessionless frame lists model connections without exposing credential fields', async () => {
  const {createBindings} = await import('../../../packages/sr-sdk/src/stage/capabilities.ts');
  const config = {id:'one', name:'Story', providerId:'a', modelId:'chat', taskTags:['text-generation']};
  const signal = new AbortController().signal;
  const host = sessionOperations(null,null,async path => {
    assert.equal(path,'v1/api-model-configs?task=text-generation&limit=2');
    return {items:[{...config,credentialStatus:'configured'}],nextCursor:null,hasMore:false};
  });
  const caps = createBindings((method,data) => host.dispatch(method,data,signal));
  assert.deepEqual((await caps.models.list({task:'text-generation',limit:2})).items,[config]);
});

test('WorldStory merges a concurrent snapshot and deltas per message in arrival order', () => {
  const update = (id, offset, content, snapshot) => ({event:'run.delta', data:{
    runId:'r', messageId:id, offset, timestamp:1, status:snapshot === undefined ? 'streaming' : 'complete',
    messages:[{role:'assistant',delta:{content},...(snapshot === undefined ? {} : {snapshot:{content:snapshot}})}],
  }});
  let page = {items:[{id:'r',messages:[{id:'a',role:'assistant',status:'streaming',content:'门开',timestamp:1}]}]};
  page = mergeOutput(page, update('a', 0, '门'));
  page = mergeOutput(page, update('a', 1, '开了'));
  assert.equal(page.items[0].messages[0].content, '门开了');
  page = mergeOutput(page, update('a', 3, '', '开门'));
  page = mergeOutput(page, update('b', 0, '第二句'));
  page = mergeOutput(page, update('a', 2, '迟到'));
  assert.deepEqual(page.items[0].messages.map(item => [item.id,item.content,item.status]), [
    ['a','开门','complete'], ['b','第二句','streaming'],
  ]);
});

test('WorldStory detects missing thinking prefixes independently from body offsets and replaces both on settlement', () => {
  const initial = {items:[{id:'r',messages:[{id:'a',role:'assistant',status:'streaming',content:'文',reasoning_content:'甲'}]}]};
  const data = {runId:'r',messageId:'a',offset:1,reasoningOffset:3,timestamp:1,status:'streaming',
    messages:[{role:'assistant',delta:{content:'',reasoning_content:'丁'}}]};
  assert.equal(mergeOutput(initial,{data}), initial);
  const settled = mergeOutput(initial,{data:{...data,status:'complete',
    messages:[{role:'assistant',delta:{content:''},snapshot:{content:'定稿'}}]}});
  assert.equal(settled.items[0].messages[0].content,'定稿');
  assert.equal(settled.items[0].messages[0].reasoning_content,undefined);
});

test('stopped story history shows saved content and only live failures notify', {
  skip: chrome ? false : 'Set CHROME_PATH to run the browser component test',
}, async () => {
  await runBrowserFixture(fileURLToPath(new URL('./fixtures/story-stop-notices.tsx', import.meta.url)));
});

test('turn actions copy the displayed run without reading retired state', {skip: !chrome}, async () => {
  const entry = fileURLToPath(new URL('./fixtures/story-turn-actions.tsx', import.meta.url));
  for (const size of ['1280,800', '375,700']) await runBrowserFixture(entry, {}, size);
});

test('composer restores saved models, fills empty sessions and saves thinking depth', {
  skip: chrome ? false : 'Set CHROME_PATH to run the browser component test',
}, async () => {
  const entry = fileURLToPath(new URL('./fixtures/composer-model.tsx', import.meta.url));
  for (const size of ['1280,800','375,700']) await runBrowserFixture(entry, {}, size);
});

test('typing, sending and stopping preserve the composer action layout', {
  skip: chrome ? false : 'Set CHROME_PATH to run the browser component test',
}, async () => {
  const entry = fileURLToPath(new URL('./fixtures/composer-actions.tsx', import.meta.url));
  for (const size of ['1280,800','375,700']) await runBrowserFixture(entry, {}, size);
});

test('agent RPC binds the importing component, revokes replaced plugin instances and leaves the composer idle', async () => {
  const {createBindings} = await import('../../../packages/sr-sdk/src/stage/capabilities.ts');
  const {ComponentScopes} = await import('../src/stage-host/component-scopes.ts');
  const lifetime = new AbortController();
  const scopes = new ComponentScopes('world', lifetime.signal);
  const modules = {code:{Card:'','acme/tools/Panel':''}, pluginOwners:{'acme/tools/Panel':'acme/tools'},
    instances:{'acme/tools':'instance-1'}, errors:{}};
  const tokens = scopes.bind(modules);
  const calls = [];
  const host = sessionOperations('session','world',async (url,options) => {
    calls.push({url,...JSON.parse(options.body),signal:options.signal});
    return {text:'ok'};
  }, scopes);
  const command = (method,data,signal) => host.dispatch(method,data,signal ?? lifetime.signal);
  const req = {modelConfigId:undefined,agentId:'suggest',input:'Suggestions?',options:{maxOutputTokens:32}};
  const plugin = createBindings(command,tokens['acme/tools/Panel']);
  await plugin.agent.execute(req);
  await createBindings(command,tokens.Card).agent.execute(req);
  assert.deepEqual(calls.map(c=>c.binding),[
    {kind:'plugin',packageId:'acme/tools',componentId:'Panel',instance:'instance-1'},
    {kind:'world',worldId:'world',componentId:'Card'},
  ]);
  assert.equal(calls[0].url,'v1/agent/execute');
  const trace={commandId:'suggest',commandExecutionId:'8bf4d59d-c619-45fa-87f2-a9608389aef3'};
  const controls=new AbortController();
  const bound=createBindings(command,tokens['acme/tools/Panel'],{...trace,signal:controls.signal});
  await Promise.all([bound.agent.execute(req),bound.agent.execute(req)]);
  assert.deepEqual(calls.slice(2).map(c=>c.agentId),['suggest','suggest']);
  assert.equal(calls[0].trace,undefined);
  controls.abort();
  assert.equal(calls[2].signal.aborted,true);
  await assert.rejects(command('agent.execute',{scope:tokens.Card,request:req,trace:{...trace,ownerId:'other'}}),/INVALID_REQUEST/);
  await assert.rejects(createBindings(command,'acme/tools').agent.execute(req), /API_NOT_ALLOWED/);
  scopes.bind({...modules,instances:{'acme/tools':'instance-2'}},true);
  assert.equal(calls[0].signal.aborted,true);
  await assert.rejects(plugin.agent.execute(req),/API_NOT_ALLOWED/);
  assert.equal(calls[1].signal.aborted,false);
  const runtime = new SessionRuntime(command);
  runtime.status='idle';
  const received=[];
  runtime.events.subscribe(['acme/tools.run.created'], e=>received.push(e.event));
  runtime.accept({event:'acme/tools.run.created',data:{action:'agent.execute'}});
  assert.deepEqual(received,['acme/tools.run.created']);
  assert.equal(runtime.active,null);
  assert.equal(runtime.status,'idle');
  lifetime.abort();
  assert.equal(calls[1].signal.aborted,true);
});

test('writes blobs as the importing component in settings, preview and session stages', async () => {
  const {ComponentScopes} = await import('../src/stage-host/component-scopes.ts');
  const blob = new Blob([new Uint8Array(3_000_000)]);
  for (const [session, world, entry, root] of [
    [null, null, 'Setting', 'plugins/acme/settings'],
    [null, 'demo', 'Card', 'worlds/demo/assets'],
    ['session', 'demo', 'Card', 'worlds/demo/assets'],
  ]) {
    const life = new AbortController();
    const scopes = new ComponentScopes(world, life.signal);
    const owners = {'acme/other/Audio':'acme/other'};
    if (!world) owners.Setting = 'acme/settings';
    const tokens = scopes.bind({code:{[entry]:'', 'acme/other/Audio':''}, errors:{}, pluginOwners:owners});
    const calls = [];
    const host = sessionOperations(session,world,async (url,options) => {
      calls.push({url,options});
      return 'assetPath';
    },scopes);
    for (const [id, target] of [[entry,root],['acme/other/Audio','plugins/acme/other']]) {
      const data = {file:blob,relativePath:'声音/a.wav',scope:tokens[id]};
      assert.equal(await host.dispatch('assets.write',data,life.signal),'assetPath');
      assert.equal(calls.at(-1).url, 'v1/assets/' + target + '/' + encodeURIComponent('声音') + '/a.wav');
      assert.equal(calls.at(-1).options.body,blob);
      assert.equal(calls.at(-1).options.headers['Content-Type'],'application/octet-stream');
      await assert.rejects(host.dispatch('assets.write',{...data, owner:'other'},life.signal));
    }
    life.abort();
    assert.ok(calls.every(({options}) => options.signal.aborted));
  }
});

test('a settings component and its imported plugin each receive their own asset writer', {skip: !chrome}, async () => {
  await runBrowserFixture(fileURLToPath(new URL('./fixtures/asset-write.tsx', import.meta.url)));
});

test('TTS reader keeps concurrent results attached to their messages', {skip: !chrome}, async () => {
  await runBrowserFixture(fileURLToPath(new URL('./fixtures/tts-reader.tsx', import.meta.url)));
});

test('TTS model discovery is available without a session and generation requires a session',async () => {
  const {createBindings} = await import('../../../packages/sr-sdk/src/stage/capabilities.ts');
  const calls = [];
  const host = sessionOperations(null,null,async url => {
    calls.push(url);
    return url.includes('parameters') ? {operation:'tts'} : {items:[],nextCursor:null,hasMore:false};
  });
  const caps = createBindings((method,input) => host.dispatch(method,input,signal),'scope');
  await caps.models.list({task:'text-to-speech'});
  assert.equal((await caps.models.describe({modelConfigId:'voice',operation:'tts'})).operation,'tts');
  assert.deepEqual(calls,['v1/api-model-configs?task=text-to-speech','v1/api-model-configs/voice/parameters?operation=tts']);
  await assert.rejects(caps.capabilities.tts({text:'hi',modelConfigId:'voice'}),/SESSION_UNAVAILABLE/);
});

test('the TTS bridge allows the synthesis deadline and cancels pending calls when the frame disconnects', async t => {
  const {StageBridge} = await import('../src/stage-frame-protocol.ts');
  t.mock.timers.enable({apis:['setTimeout']});
  const sent = [];
  const bridge = new StageBridge();
  bridge.connect({postMessage:value=>sent.push(value),close:()=>{}});
  const pending = bridge.command('capabilities.tts',{});
  t.mock.timers.tick(60_000);
  assert.equal(sent.length,1);
  bridge.receive({type:'response',id:sent[0].id,data:'done'});
  assert.equal(await pending,'done');
  const other = bridge.command('capabilities.tts',{timeoutMs:180_000});
  bridge.disconnect();
  await assert.rejects(other,/disconnected/);
});

test('images use their own deadline and allow a slow call to complete',async t => {
  const {StageBridge} = await import('../src/stage-frame-protocol.ts');
  t.mock.timers.enable({apis:['setTimeout']});
  const sent = [];
  const bridge = new StageBridge();
  bridge.connect({postMessage:value=>sent.push(value),close(){}});
  const pending = bridge.command('capabilities.generateImages',{});
  t.mock.timers.tick(119_999);
  assert.equal(sent.length,1);
  bridge.receive({type:'response',id:sent[0].id,data:{images:['asset']}});
  assert.deepEqual(await pending,{images:['asset']});
  const other=bridge.command('capabilities.generateImages',{timeoutMs:180_000});
  t.mock.timers.tick(209_999);
  assert.equal(sent.length,2);
  t.mock.timers.tick(1);
  await assert.rejects(other,/REQUEST_TIMEOUT/);
  assert.equal(sent.at(-1).type,'cancel');
});

test('world and plugin components generate images, display and reuse a result and cancel on unmount', {skip: !chrome}, async () => {
  await runBrowserFixture(fileURLToPath(new URL('./fixtures/image-reader.tsx',import.meta.url)), {loader:{'.wasm':'file'}});
});

test('images require a bound session and reject component-supplied ownership',async () => {
  const {createBindings}=await import('../../../packages/sr-sdk/src/stage/capabilities.ts');
  const {ComponentScopes}=await import('../src/stage-host/component-scopes.ts');
  const scopes=new ComponentScopes('w',signal);
  const tokens=scopes.bind({code:{Card:'component'},errors:{}});
  const input={modelConfigId:'m',prompt:'draw'};
  const req=()=>assert.fail('rejected image request reached HTTP');
  for(const [session,scope,reason] of [[null,tokens.Card,/SESSION_UNAVAILABLE/],['s',undefined,/API_NOT_ALLOWED/]]){
    const host=sessionOperations(session,'w',req,scopes);
    const caps=createBindings((method,data)=>host.dispatch(method,data,signal),scope);
    await assert.rejects(caps.capabilities.generateImages(input),reason);
  }
  const host=sessionOperations('s','w',req,scopes);
  await assert.rejects(host.dispatch('capabilities.generateImages',{scope:tokens.Card,request:{...input,owner:'other'}},signal),/INVALID_REQUEST/);
});
