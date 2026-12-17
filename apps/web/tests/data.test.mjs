import {test} from 'node:test';
import assert from 'node:assert/strict';
import {sessionOperations} from '../src/stage-host/commands.ts';
import {ComponentScopes} from '../src/stage-host/component-scopes.ts';
import {StageBridge} from '../src/stage-frame-protocol.ts';
import {createCapabilities} from '../../../packages/sr-sdk/src/stage/capabilities.ts';

function fixture(session='s') {
  const lifetime = new AbortController();
  const scopes = new ComponentScopes('world', lifetime.signal);
  const keys = scopes.bind({code:{Card:''}, errors:{}});
  const host = sessionOperations(session,'world',undefined,scopes);
  const sdk = createCapabilities((method,input,signal,...controls) =>
    host.dispatch(method,input,signal ?? lifetime.signal,...controls), keys.Card);
  return {sdk,host,keys,lifetime};
}
const ok = data => ({success:true, errorCode:null, errorMessage:'',data});
const events = frames => new Response(frames.map(([event,data])=>'event: '+event+'\ndata: '+JSON.stringify(data)+'\n\n').join(''),
  {headers:{'content-type':'text/event-stream'}});
const usage = {inputTokens:10,outputTokens:9,totalTokens:19,cacheReadTokens:0,cacheWriteTokens:0,complete:true};
const input = Object.freeze({agentId:'agent',input:'next',options:{maxOutputTokens:30}});

test('all three invocation forms stream events and resolve to the final result without changing input',async t=>{
  const {sdk}=fixture();
  const paths=[];
  const context={threadId:'s',runId:'source'};
  const result={text:'好',usage};
  t.mock.method(globalThis,'fetch',async (path,init)=>{
    paths.push(path);
    if (path.endsWith('/context')) return Response.json(ok(context));
    const recorded=path.endsWith('/runs');
    const body=JSON.parse(init.body);
    assert.equal(init.headers.get('accept'),'text/event-stream');
    assert.equal(body.agentId,'agent');
    assert.equal(body.binding.componentId,'Card');
    assert.equal(body.options.maxOutputTokens,30);
    assert.deepEqual(body.context,path.includes('/threads/')?undefined:context);
    const frames=[];
    if (recorded) frames.push(['accepted',{runId:'new'}]);
    frames.push(['run.delta',{messages:[{role:'assistant',delta:{content:'好'}}]}],['run.usage',{usage}],
      ['result',ok({...result,...(recorded?{runId:'new',status:'completed'}:{finishReason:'stop'})})]);
    return events(frames);
  });
  const borrowed={...input,context:await sdk.thread.getContext()};
  for (const [invoke,request] of [[sdk.agent.execute,borrowed],[sdk.runs.start,borrowed],[sdk.thread.run,input]]) {
    const order=[];
    const answer=await invoke(request,{onAccepted:id=>order.push(id),onEvent:e=>order.push(e.event)});
    assert.deepEqual(order,[...(invoke===sdk.agent.execute?[]:['new']),'run.delta','run.usage']);
    assert.equal(answer.text,'好');
    assert.deepEqual(answer.usage,usage);
  }
  assert.deepEqual(paths,['/api/v1/threads/s/context','/api/v1/agent/execute','/api/v1/runs','/api/v1/threads/s/runs']);
  assert.deepEqual(borrowed,{...input,context});
});

test('direct calls work without a thread and reject missing terminal events or reported errors',async t=>{
  const {sdk}=fixture(null);
  const responses=[events([['run.delta',{}]]),events([['error',{success:false,errorCode:'AGENT_TIMEOUT',errorMessage:'timeout',data:null,usage}]])];
  t.mock.method(globalThis,'fetch',async(path,init)=>{
    assert.equal(path,'/api/v1/agent/execute');
    assert.equal(JSON.parse(init.body).sessionId,undefined);
    return responses.shift();
  });
  await assert.rejects(sdk.thread.getContext(),/SESSION_UNAVAILABLE/);
  await assert.rejects(sdk.agent.execute(input),{errorCode:'INVALID_RESPONSE'});
  await assert.rejects(sdk.agent.execute(input),{errorCode:'AGENT_TIMEOUT',data:{usage}});
});

test('pending thread submissions exclude sends and release after rejection',async t=>{
  const {sdk,host,lifetime}=fixture();
  const deferred=Promise.withResolvers();
  let requests=0;
  t.mock.method(globalThis,'fetch',async()=>++requests===1?deferred.promise:Response.json(ok({runId:'second'})));
  const first=sdk.thread.run(input);
  const send=()=>host.dispatch('session.send',{text:'continue'},lifetime.signal);
  await assert.rejects(send(),/SESSION_NOT_IDLE/);
  deferred.reject(Error('lost connection'));
  await assert.rejects(first);
  assert.deepEqual(await send(),{runId:'second'});
  assert.equal(requests,2);
});

test('run data binds caller and key while preserving JSON null and rejecting caller-supplied namespaces',async t=>{
  const {sdk,keys,host,lifetime}=fixture();
  const paths=[];
  const key={runId:'source',key:'choice'};
  t.mock.method(globalThis,'fetch',async(path,init)=>{
    paths.push(path);
    const body=JSON.parse(init.body);
    assert.deepEqual(body.binding,{kind:'world',componentId:'Card',worldId:'world'});
    assert.equal(body.sessionId,'s');
    assert.equal(body.key,'choice');
    if (path.endsWith('/set')) assert.equal(body.value,null);
    return Response.json(ok({key:'choice',value:null,version:2}));
  });
  await sdk.runData.set({...key,value:null,version:1});
  assert.equal((await sdk.runData.get(key)).value,null);
  await sdk.runData.delete({...key,version:2});
  await assert.rejects(sdk.runData.get({...key,namespace:'platform:sr'}),/INVALID_REQUEST/);
  await assert.rejects(sdk.runData.set({...key,value:{x:undefined}}),/INVALID_REQUEST/);
  await assert.rejects(host.dispatch('capabilities.runAgent',{scope:keys.Card,request:{}},lifetime.signal),/API_NOT_ALLOWED/);
  assert.deepEqual(paths,['set','get','delete'].map(action=>'/api/v1/runs/source/data/'+action));
});

test('port callbacks stay local, receive progress once and stop after cancellation',async()=>{
  const bridge=new StageBridge();
  const messages=[];
  bridge.connect({postMessage:m=>messages.push(structuredClone(m)),close(){}});
  const {signal}=new AbortController();
  const sdk=createCapabilities(bridge.command,'scope');
  const seen=[];
  const task=sdk.runs.start(input,{signal,onAccepted:id=>seen.push(id),onEvent:e=>seen.push(e.event)});
  const [{id}]=messages;
  bridge.receive({type:'accepted',id,data:'id'});
  bridge.receive({type:'progress',id,data:{event:'run.tool'}});
  bridge.receive({type:'response',id,data:{runId:'id'}});
  assert.deepEqual(await task,{runId:'id'});
  const control=new AbortController();
  const active=sdk.agent.execute(input,{signal:control.signal,onEvent:e=>seen.push(e.event)});
  control.abort();
  await assert.rejects(active,{name:'AbortError'});
  bridge.receive({type:'progress',id:messages[1].id,data:{event:'run.usage'}});
  assert.deepEqual(seen,['id','run.tool']);
  assert.equal(messages.at(-1).type,'cancel');
  bridge.disconnect();
});
