import {fileURLToPath} from 'node:url';
import {chrome, runBrowserFixture} from './browser-fixture.mjs';
import { mergeOutput } from '../../../packages/sr-sdk/src/stage/merge-output.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {sessionOperations} from '../src/stage-host/commands.ts';
import {SessionRuntime} from '../../../packages/sr-sdk/src/stage/runtime.ts';
const signal=new AbortController().signal;
test('bound proxy sends v15 identities, scopes, pagination and rejects unbound targets',async()=>{
  const calls=[];
  const host=sessionOperations('s','w',async(path,options)=>calls.push([path,options.body&&JSON.parse(options.body)]));
  await host.dispatch('state.query',{target:{scope:'run',runId:'a'},paths:[]},signal);
  await host.dispatch('composer.stop',{runId:'r'},signal);
  await host.dispatch('runs.query',{limit:1,cursor:'abc'},signal);
  assert.deepEqual(calls,[['v1/state/query',{scope:'run',sessionId:'s',runId:'a',paths:[]}],['v1/sessions/s/narrative/runs/r/stop',{}],['v1/sessions/s/runs?limit=1&cursor=abc',undefined]]);
  for(const [name,data] of [['fetch',{}],['composer.regenerate',{runId:'old'}],['runs.query',{afterSeq:9}],['runs.get',{runId:'..'}],['state.query',{target:{scope:'global',worldId:'other'}}],['assist.stop',{requestId:'other'}]]){
    await assert.rejects(host.dispatch(name,data,signal));
  }
});
test('plugin record operations bind package and session and preserve ids, revisions and JSON values', async () => {
  const allowed = 'acme/weather';
  const record = {id:'9007199254740993', revision:1, data:null};
  const updated = {...record, revision:2, data:[false]};
  const calls = [];
  const host = sessionOperations('s', 'world', async (path, options) => {
    assert.equal(options.method, 'POST');
    assert.ok(path.startsWith('v1/plugins/acme/weather/run-data/'));
    const action = path.split('/').pop();
    calls.push([action, JSON.parse(options.body)]);
    return {query:[record], add:record, update:updated, delete:{}}[action];
  }, new Set([allowed]));
  const stage = new SessionRuntime((method, input, signal) => host.dispatch(method, input, signal));
  const store = stage.pluginView(allowed).runData;
  assert.deepEqual(await store.addRecord('r', null), record);
  assert.deepEqual(await store.getRecord('r'), [record]);
  assert.deepEqual(await store.updateRecord('r',record.id,[false],1), updated);
  assert.equal(await store.deleteRecord('r',record.id,2), undefined);
  const scope = {sessionId:'s', runId:'r'};
  assert.deepEqual(calls, [
    ['add', {...scope,data:null}], ['query', scope],
    ['update', {...scope,id:record.id,data:[false],expectedRevision:1}],
    ['delete', {...scope,id:record.id,expectedRevision:2}],
  ]);
  await assert.rejects(stage.pluginView('other/package').runData.addRecord('r', null), /API_NOT_ALLOWED/);
  await assert.rejects(host.dispatch('plugin.runData.deleteRecord', {pluginId:allowed,sessionId:'other',runId:'r'}, signal),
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
test('session calibrates without components, preserves raw events and ignores stale acceptance after settlement',async()=>{
  const pending=[],calls=[];
  const runtime=new SessionRuntime(async(name,data)=>{calls.push([name,data]);return new Promise(resolve=>pending.push(resolve));});
  runtime.connection(true);pending.shift()(page);await new Promise(setImmediate);
  assert.equal(runtime.status,'idle');
  const received=[];
  runtime.events.subscribe(['run.stopped','future.event'],e=>{received.push(e);});
  const send=runtime.send('继续');
  const data={runId:'r',tipEntryId:'u',messages:[{id:'u',role:'user'}],userEntryId:'u'};
  runtime.accept({event:'run.created',data});
  runtime.accept({event:'run.stopped',data:{...data,stop_reason:'summary_failed',tipEntryId:'summary',savedMessageIds:['u']}});
  pending.shift()(data);await send;
  assert.equal(runtime.status,'idle');
  assert.equal(runtime.latestRunId, 'r');
  const event={event:'future.event',data:{nested:{opaque:true}}};runtime.accept(event);
  assert.deepEqual(received.at(-1),event);assert.equal(received[0].data.stop_reason,'summary_failed');
  runtime.connection(false);assert.equal(runtime.status,'unknown');runtime.connection(true);pending.shift()(page);await new Promise(setImmediate);
  assert.deepEqual(calls.map(pair=>pair[0]),['runs.query','session.send','runs.query']);
  runtime.close();
});
test('latest Run follows calibration, consecutive runs across reconnects', async () => {
  const pending = [];
  const runtime = new SessionRuntime(() => new Promise(resolve => pending.push(resolve)));
  const snapshots = [];
  runtime.watch(() => snapshots.push([runtime.status, runtime.latestRunId]));
  function created(runId) {
    runtime.accept({event: 'run.created', data: {runId, messages: [{id: 'u'}], tipEntryId: 'u'}});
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
  runtime.accept({event: 'run.completed', data: {runId: 'new'}});
  assert.deepEqual(snapshots.at(-1), ['idle', 'new']);
  created('next');
  assert.deepEqual(snapshots.at(-1), ['generating', 'next']);
  runtime.accept({event: 'run.stopped', data: {runId: 'next'}});
  assert.deepEqual(snapshots.at(-1), ['idle', 'next']);

  // A fresh snapshot can change only the ID, without changing the session status.
  const calibration = runtime.calibrate();
  pending.shift()(snapshot('latest'));
  await calibration;
  assert.deepEqual(snapshots.at(-1), ['idle', 'latest']);
  runtime.close();
});
test('readonly history retains exact stopped reasons',async()=>{
  const run={id:'r',status:'stopped',stopReason:'output_limit_reached',messages:[{id:'a',role:'assistant',status:'partial',content:'部分正文',timestamp:1}]};
  const runtime=new SessionRuntime(async(name)=>name==='runs.get'?run:{...page,items:[run]});
  assert.deepEqual((await runtime.runs.query({limit:1})).items[0],await runtime.runs.get('r'));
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
  runtime.accept({event:'plugin.runData.committed',data:{}});
  off();
  runtime.accept({event,data:{name:'another'}});
  assert.deepEqual(names,[[event,'weather.ready'],['plugin:acme/test','weather.ready']]);
  assert.deepEqual(exact,['weather.ready','another']);
  assert.throws(()=>runtime.events.subscribe(['plugin:acme/*'],()=>{}));
});

test('a sessionless frame lists model connections without exposing credential fields', async () => {
  const {createCapabilities} = await import('../../../packages/sr-sdk/src/stage/capabilities.ts');
  const config = {id:'one', name:'Story', providerId:'a', modelId:'chat', taskTags:['text-generation']};
  const signal = new AbortController().signal;
  const host = sessionOperations(null,null,async path => {
    assert.equal(path,'v1/api-model-configs?task=text-generation&limit=2');
    return {items:[{...config,credentialStatus:'configured'}],nextCursor:null,hasMore:false};
  });
  const caps = createCapabilities((method,data) => host.dispatch(method,data,signal));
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

test('turn actions target the displayed run and refresh its open snapshot', {skip: !chrome}, async () => {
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
  const {createCapabilities} = await import('../../../packages/sr-sdk/src/stage/capabilities.ts');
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
  }, new Set(['acme/tools']), scopes);
  const command = (method,data,signal) => host.dispatch(method,data,signal ?? lifetime.signal);
  const req = {modelConfigId:undefined,context:{kind:'session',input:'Suggestions?'},options:{maxOutputTokens:32}};
  const plugin = createCapabilities(command,tokens['acme/tools/Panel']);
  await plugin.runAgent(req);
  await createCapabilities(command,tokens.Card).runAgent(req);
  assert.deepEqual(calls.map(c=>c.binding),[
    {kind:'plugin',packageId:'acme/tools',componentId:'Panel',instance:'instance-1'},
    {kind:'world',worldId:'world',componentId:'Card'},
  ]);
  assert.equal(calls[0].url,'v1/capabilities/agent');
  const trace={commandId:'suggest',commandExecutionId:'8bf4d59d-c619-45fa-87f2-a9608389aef3'};
  const controls=new AbortController();
  const bound=createCapabilities(command,tokens['acme/tools/Panel'],{...trace,signal:controls.signal});
  await Promise.all([bound.runAgent(req),bound.runAgent(req)]);
  assert.deepEqual(calls.slice(2).map(c=>c.trace),[trace,trace]);
  assert.equal(calls[0].trace,undefined);
  controls.abort();
  assert.equal(calls[2].signal.aborted,true);
  await assert.rejects(command('capabilities.runAgent',{scope:tokens.Card,request:req,trace:{...trace,ownerId:'other'}}),/INVALID_REQUEST/);
  await assert.rejects(createCapabilities(command,'acme/tools').runAgent(req), /API_NOT_ALLOWED/);
  scopes.bind({...modules,instances:{'acme/tools':'instance-2'}},true);
  assert.equal(calls[0].signal.aborted,true);
  await assert.rejects(plugin.runAgent(req),/API_NOT_ALLOWED/);
  assert.equal(calls[1].signal.aborted,false);
  const runtime = new SessionRuntime(command);
  runtime.status='idle';
  const received=[];
  runtime.events.subscribe(['acme/tools.run.created'], e=>received.push(e.event));
  runtime.accept({event:'acme/tools.run.created',data:{action:'capabilities.runAgent'}});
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
    },new Set(),scopes);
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
  const {createCapabilities} = await import('../../../packages/sr-sdk/src/stage/capabilities.ts');
  const calls = [];
  const host = sessionOperations(null,null,async url => {
    calls.push(url);
    return url.includes('parameters') ? {operation:'tts'} : {items:[],nextCursor:null,hasMore:false};
  });
  const caps = createCapabilities((method,input) => host.dispatch(method,input,signal),'scope');
  await caps.models.list({task:'text-to-speech'});
  assert.equal((await caps.models.describe({modelConfigId:'voice',operation:'tts'})).operation,'tts');
  assert.deepEqual(calls,['v1/api-model-configs?task=text-to-speech','v1/api-model-configs/voice/parameters?operation=tts']);
  await assert.rejects(caps.tts({text:'hi',modelConfigId:'voice'}),/SESSION_UNAVAILABLE/);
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
