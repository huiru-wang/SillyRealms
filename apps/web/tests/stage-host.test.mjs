import test from 'node:test';
import assert from 'node:assert/strict';
import {sessionOperations} from '../src/stage-host/commands.ts';
import {SessionRuntime} from '../../../packages/sr-sdk/src/stage/runtime.ts';
const flags={characterSprites:true,actionSuggestions:true};
const signal=new AbortController().signal;
test('bound proxy sends v15 identities, scopes, pagination and rejects unbound targets',async()=>{
  const calls=[];
  const host=sessionOperations('s','w',()=>flags,async(path,options)=>calls.push([path,options.body&&JSON.parse(options.body)]));
  await host.dispatch('state.query',{target:{scope:'message',entryId:'a'},paths:[]},signal);
  await host.dispatch('composer.regenerate',{},signal);
  await host.dispatch('runs.query',{limit:1,cursor:'abc'},signal);
  assert.deepEqual(calls,[['v1/state/query',{scope:'message',sessionId:'s',entryId:'a',paths:[]}],['v1/sessions/s/narrative/runs/regenerate',undefined],['v1/sessions/s/narrative/runs?limit=1&cursor=abc',undefined]]);
  for(const [name,data] of [['fetch',{}],['composer.regenerate',{runId:'old'}],['runs.query',{afterSeq:9}],['runs.get',{runId:'..'}],['state.query',{target:{scope:'global',worldId:'other'}}],['assist.stop',{requestId:'other'}]]){
    await assert.rejects(host.dispatch(name,data,signal));
  }
});
const page={items:[],activeRunId:null,hasMore:false,nextCursor:null,tipEntryId:'a0'};
test('regenerate sends one bodyless POST even when the displayed run is older', async () => {
  const calls = [];
  const host = sessionOperations('s', 'w', () => flags, async (path, options) => {
    calls.push([path, options.method, options.body]);
    if (options.method === 'POST') {
      return {runId:'newer', assistantEntryId:'retry', userEntryId:'u2', tipEntryId:'u2'};
    }
    return {...page, items:[{id:'older', status:'completed', messages:[{id:'u1',role:'user'}]}]};
  });
  const runtime = new SessionRuntime((method, input) => host.dispatch(method, input, signal), flags);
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
  const runtime=new SessionRuntime(async(name,data)=>{calls.push([name,data]);return new Promise(resolve=>pending.push(resolve));},flags);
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
  const event={event:'future.event',data:{nested:{opaque:true}}};runtime.accept(event);
  assert.deepEqual(received.at(-1),event);assert.equal(received[0].data.stop_reason,'summary_failed');
  runtime.connection(false);assert.equal(runtime.status,'unknown');runtime.connection(true);pending.shift()(page);await new Promise(setImmediate);
  assert.deepEqual(calls.map(pair=>pair[0]),['runs.query','session.send','runs.query']);
  runtime.close();
});
test('reply assist reaches the server without a capability flag and preserves the draft on rejection', async()=>{
  const calls=[];
  const ops=sessionOperations('s','w',()=>{throw Error('unexpected capability read');},async(path,options)=>{
    calls.push([path,JSON.parse(options.body)]);
    throw Error('REPLY_ASSIST_NOT_CONFIGURED');
  });
  const runtime=new SessionRuntime((method,input)=>ops.dispatch(method,input,signal),flags);
  await runtime.setDraft('原稿');
  await assert.rejects(runtime.startAssist('request-1'),/REPLY_ASSIST_NOT_CONFIGURED/);
  assert.deepEqual(calls,[['v1/sessions/s/reply-assist',{requestId:'request-1',draftText:'原稿'}]]);
  assert.equal(runtime.draft,'原稿');
  assert.equal(runtime.assistId,null);
  runtime.close();
});
test('wrong assist request cannot write draft and readonly history retains exact stopped reasons',async()=>{
  const run={id:'r',assistantEntryId:'a',status:'stopped',stopReason:'output_limit_reached',messages:[{id:'a',role:'assistant',status:'partial',reasoning_content:'想'}]};
  const runtime=new SessionRuntime(async(name)=>name==='runs.get'?run:{...page,items:[run]},flags);
  assert.deepEqual((await runtime.runs.query({limit:1})).items[0],await runtime.runs.get('r'));
  await runtime.setDraft('原稿');runtime.assistId='mine';
  runtime.accept({event:'reply_assist.completed',data:{requestId:'other',snapshot:{content:'外部'}}});
  assert.equal(runtime.draft,'原稿');assert.deepEqual(await runtime.setDraft('覆盖'),{ok:false,reason:'assist_active'});
  runtime.accept({event:'reply_assist.completed',data:{requestId:'mine',snapshot:{content:'定稿'}}});
  assert.equal(runtime.draft,'定稿');runtime.close();assert.deepEqual(await runtime.setDraft(''),{ok:false,reason:'session_closed'});
});

test('state writes preserve JSON values and reject values that HTTP would silently change', async()=>{
  const writes=[];
  const ops=sessionOperations('s','w',()=>flags,async(_,options)=>writes.push(JSON.parse(options.body)));
  const write=value=>ops.dispatch('state.update',{target:{scope:'session'},updates:[{path:'story',value}]},signal);
  await write({scene:[0,false,null]});
  for(const invalid of [NaN,undefined,new Map(),new Date(0)])await assert.rejects(write(invalid),/INVALID_REQUEST/);
  assert.deepEqual(writes,[{sessionId:'s',scope:'session',updates:[{path:'story',value:{scene:[0,false,null]}}]}]);
});
