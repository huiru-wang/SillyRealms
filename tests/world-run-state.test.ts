import {it,expect,onTestFinished,vi} from 'vitest';
import {runCard,choice,card,json} from './fixtures/world.js';
import {setup,accepted} from './fixtures/world-provider/index.js';
import {service,stream} from './fixtures/server.js';
import {createRunState} from '@sillyrealms/server/testing';
import {modelServer,response} from './fixtures/model-server.js';
import {textConfig} from './fixtures/model-credentials.js';
import {narrative} from './fixtures/world-provider/narrative.js';

async function story(source:unknown=runCard()){
  const env=await setup();
  onTestFinished(()=>env.runtime.close());
  env.definition.instructions=[{id:'a',content:'story'}];
  await env.library.import(json(source));
  const {sessionId}=env.saves.create(choice);
  const t={sessionId,threadId:'main'},rt=env.runtime.getSessionRuntime(sessionId);
  const opening=env.thread.tip(t)!.runId;
  const row=(runId:string)=>env.thread.runData(t,runId,'world').get('state');
  const run=(input='buy')=>rt.run({input},accepted);
  return {...env,t,sessionId,rt,row,opening,run};
}
const title='【本轮叙事状态】';
it.each([true,false])('separates world variable export (%s) from keyword messages and settlement',async variables=>{
  const c=runCard();
  Object.assign(c.data,{lorebook:{entries:[{id:'market',prompt:'Market info',load:{mode:'on_mention',keywords:['buy']}}]}});
  const {run,requests,log,params,row,definition}=await story(c);
  definition.instructions=[{id:'character',content:'character=<%- providers["sillyrealms/world"].user.name %>'}];
  Object.assign(params,{variables,context:!variables});
  const errors=vi.spyOn(console,'error').mockImplementation(()=>{});
  try{
    const result=await run();
    expect(result.status).toBe('completed');
    expect(log).toEqual(['bind',variables?'variables':'context','tools']);
    const text=JSON.stringify(requests[0]!.messages);
    expect(text.includes('character=Player')).toBe(variables);
    expect(text.includes('Market info')).toBe(!variables);
    expect(text.includes(title)).toBe(!variables);
    expect(!!row(result.runId)).toBe(!variables);
    if(!variables){
      expect(errors).toHaveBeenCalledWith(expect.objectContaining({code:'TEMPLATE_VARIABLE_MISSING'}));
      await expect.poll(()=>requests.length).toBe(2);
      expect(requests[1]!.phase).toBe('direct');
    }else expect(requests).toHaveLength(1);
  }finally{errors.mockRestore();}
});
it('uses one temporary user message after materials, including on continuation, without altering history',async()=>{
  const c=runCard();
  Object.assign(c.data,{lorebook:{entries:[{id:'market',prompt:'Market info',load:{mode:'on_mention',keywords:['buy']}},
    {id:'food',prompt:'Food info',load:{mode:'on_demand',description:'hint'}}]}});
  const {run,rt,row,opening,requests,thread,t,steps}=await story(c);
  await rt.execute({input:'buy',agentId:'narrative'});
  expect(requests[0]!.messages.at(-2)?.content).toContain(title);
  expect(thread.runs(t).items).toHaveLength(1);
  steps.push(['food']);
  const first=await run();
  for(const q of requests.filter(q=>q.phase==='initial'||q.phase==='continuation')){
    const index=q.messages.findIndex(m=>m.role==='user'&&m.content==='buy');
    expect(q.messages[index-2]?.content).toContain('Market info');
    expect(q.messages[index-1]?.content).toContain(title);
    expect(q.messages[index-1]?.content).toContain('Player可支配');
    expect(q.messages[index-1]?.content).toContain("value: '001'");
    expect(JSON.stringify(q.messages.filter(m=>m.role==='system'))).not.toContain(title);
  }
  expect(requests.some(q=>q.phase==='continuation')).toBe(true);
  expect(row(first.runId)).toEqual(row(opening));
  expect(JSON.stringify(thread.history(t).reader.page({view:'full'}))).not.toContain(title);
});
it('inherits the latest retained snapshot on regeneration, including after model failures',async()=>{
  const {thread,t,run,params,row}=await story();
  params.fail=true;
  const a=await run();
  expect(a.status).toBe('stopped');
  expect(row(a.runId)?.version).toBe(1);
  thread.runData(t,a.runId,'world').set('state',{values:{...JSON.parse(JSON.stringify(row(a.runId)!.value)).values,money:400}},1);
  params.fail=false;
  const b=await run();
  expect(row(b.runId)).toMatchObject({version:1,value:{values:{money:400}}});
  thread.deleteTail(t);
  const c=await run();
  expect(c.runId).not.toBe(b.runId);
  expect(row(c.runId)).toMatchObject({version:1,value:{values:{money:400}}});
});
it('skips unselected, tools-only, secondary threads and empty definitions',async()=>{
  const {rt,thread,row,definition,sessionId,runtime,requests}=await story();
  runtime.createThread(sessionId,'side');
  const other=await rt.run({input:'side',threadId:'side'},accepted);
  expect(thread.runData({sessionId,threadId:'side'},other.runId,'world').get('state')).toBeNull();
  definition.providers=[];
  expect(row((await rt.run({input:'tools'},accepted)).runId)).toBeNull();
  expect(row((await rt.run({input:'off',tools:[]},accepted)).runId)).toBeNull();
  expect(JSON.stringify(requests)).not.toContain(title);
  const plain=await story(card());
  expect(plain.row(plain.opening)).toBeNull();
  expect(plain.row((await plain.run()).runId)).toBeNull();
});
it.each(['missing','bad','range'])('drops unavailable %s snapshots without reverting to defaults',async reason=>{
  const {run,thread,t,row,opening,requests}=await story();
  const data=thread.runData(t,opening,'world');
  if(reason==='missing')data.delete('state');
  else data.set('state',reason==='bad'?{}:{values:{money:-1}});
  const result=await run();
  expect(row(result.runId)).toBeNull();
  expect(JSON.stringify(requests)).not.toContain(title);
  expect(result.diagnostics).toContainEqual(expect.objectContaining({event:'provider',provider:'sillyrealms/world',method:'context',status:'failed'}));
});

it('discards the staged copy if YAML generation fails after inheritance',async()=>{
  const {runState,run,requests,row,opening,remove}=await story();
  const inherit=runState.inherit;
  // Inject an unsupported YAML value only after the real draft has been prepared.
  const fault=vi.spyOn(runState,'inherit').mockImplementationOnce((data,fields)=>{
    const values=inherit(data,fields);
    Object.assign(values,{bag:1n});
    return values;
  });
  const result=await run();
  expect(fault).toHaveBeenCalledOnce();
  expect(result.diagnostics).toContainEqual(expect.objectContaining({provider:'sillyrealms/world',method:'context',status:'failed'}));
  expect(result.status).toBe('completed');
  expect(row(result.runId)).toBeNull();
  expect(row(opening)?.version).toBe(1);
  await remove();
  expect(requests.map(q=>q.phase)).toEqual(['initial']);
  expect(JSON.stringify(requests)).not.toContain(title);
});

const target={scope:'run'} as const;
const money={path:'money',value:400},tomatoes={path:'bag.items[0].count',value:10};
it('reads only one candidate across gaps and preserves absence and JSON null',async()=>{
  const {runState,sessionId,thread,t,opening,run,definition}=await story();
  definition.providers=[];definition.tools=[];
  const last=await run();
  const query=(paths:string[],runId?:string)=>runState.query(sessionId,{target:{...target,runId},paths});
  const decode=vi.spyOn(JSON,'parse');
  const result=query(['money','hp']);
  const decoded=decode.mock.calls.length;
  decode.mockRestore();
  expect(decoded).toBe(1);
  expect(result).toEqual([{path:'money',value:500,exists:true,runId:opening,version:1},
    {path:'hp',value:null,exists:false,runId:opening,version:1}]);
  expect(query([],last.runId)).toEqual([]);
  expect(query(['money'],last.runId)).toEqual([{path:'money',value:null,exists:false,runId:null,version:null}]);
  expect(()=>runState.update(sessionId,{target:{...target,runId:opening,expectedVersion:1},updates:[money]})).toThrow('RUN_CONFLICT');
  thread.runData(t,last.runId,'world').set('state',{values:{bag:null}});
  expect(query(['money','bag'])).toEqual([{path:'money',value:null,exists:false,runId:last.runId,version:1},
    {path:'bag',value:null,exists:true,runId:last.runId,version:1}]);
  expect(runState.query(sessionId,{target})).toHaveLength(1);
});
it('commits a batch once, drops notifications on outer rollback and isolates delivery failure',async()=>{
  const {store,thread,sessionId,t,opening,row}=await story();
  const seen:unknown[]=[];
  const state=createRunState(store,thread,notice=>{seen.push([notice,row(opening)?.version]);throw Error('offline');});
  const edit=(expectedVersion=1)=>state.update(sessionId,{target:{...target,runId:opening,expectedVersion},updates:[money,tomatoes]});
  const lease=thread.acquire(t,'other',new AbortController().signal);
  expect(()=>edit()).toThrow('THREAD_BUSY');lease.release();
  expect(()=>store.transaction(()=>{edit();expect(seen).toEqual([]);throw Error('rollback');})).toThrow('rollback');
  expect(row(opening)?.version).toBe(1);
  const log=vi.spyOn(console,'error').mockImplementation(()=>{});
  try{
    expect(edit().map(v=>v.version)).toEqual([2,2]);
    expect(edit(2).map(v=>v.version)).toEqual([2,2]);
    expect(()=>edit()).toThrow('VERSION_CONFLICT');
    expect(log).toHaveBeenCalledTimes(1);
  }finally{log.mockRestore();}
  expect(seen).toEqual([[{provider:'sillyrealms/world',event:'state.changed',data:{sessionId,runId:opening,threadId:'main',timestamp:expect.any(Number),payload:{scope:'run',version:2}}},2]]);
  expect(row(opening)).toMatchObject({version:2,value:{values:{money:400,bag:{items:[{count:10}]}}}});
});
it('rejects overlapping, absent, unsafe, too deep and invalid edits atomically',async()=>{
  const {runState,sessionId,opening,row}=await story();
  const change=(updates:unknown[])=>runState.update(sessionId,{target:{...target,runId:opening,expectedVersion:1},updates});
  const deep=Array.from({length:34}).reduce<object>(v=>({v}),{});
  for(const batch of [[money,money],[money,{path:'bag.items',value:[]},tomatoes],[tomatoes,{path:'bag',value:null}],
    ...[{path:'other',value:0},{path:'marketClosed',value:0},{path:'bag.items[1]',value:{}},{path:'bag.items.0',value:{}},
      {path:'bag',value:deep},{path:'bag',value:{constructor:2}},{path:'bag',value:JSON.parse('{"__proto__":2}')},{path:'bag',value:{nested:Infinity}}].map(item=>[money,item]),
    [tomatoes,{path:'money',value:-1}],[tomatoes,{path:'money',value:'400'}]])expect(()=>change(batch)).toThrow();
  expect(row(opening)).toMatchObject({version:1,value:{values:{money:500}}});
  change([tomatoes,{path:'bag.items[0].name',value:'red'},{path:'stallId',value:''},{path:'marketClosed',value:false}]);
  expect(row(opening)).toMatchObject({version:2,value:{values:{marketClosed:false,stallId:'',bag:{items:[{name:'red',count:10}]}}}});
});
it('restricts HTTP queries and edits to the bound save and the idle main thread',async()=>{
  const {call,request}=await service();
  await call('/worlds/import','POST',runCard());
  const create=async()=>'/sessions/'+(await call('/world-sessions','POST',choice)).sessionId;
  const a=await create(),b=await create();
  const base='/world/state/',query=(s:string,runId?:string)=>call(s+base+'query','POST',{target:{...target,runId},paths:['money']});
  const [{runId}]=await query(a);
  const update=(s:string,extra={})=>call(s+base+'update','POST',{target:{...target,runId,expectedVersion:1,...extra},updates:[money,tomatoes]});
  expect((await query(b,runId))[0]).toMatchObject({exists:false,runId:null});
  const badBinding=await request(a+base+'update','POST',{target:{...target,runId,expectedVersion:1},updates:[money]},{'X-SR-Binding':'stale'});
  expect(await badBinding.json()).toMatchObject({errorCode:'INVALID_BINDING'});
  await expect(update(b)).rejects.toThrow('STATE_NOT_FOUND');
  await expect(update(a,{threadId:'side'})).rejects.toThrow('INVALID_REQUEST');
  await expect(update(a,{provider:'other'})).rejects.toThrow('INVALID_REQUEST');
  const watch=stream(await request(a+'/events'));onTestFinished(()=>watch.cancel());
  expect(await update(a)).toEqual([money,tomatoes].map(({path})=>({scope:'run',path,runId,version:2,success:true,errorCode:null,errorMessage:''})));
  expect(await watch.until('session.event')).toMatchObject({provider:'sillyrealms/world',event:'state.changed',data:{runId,payload:{scope:'run',version:2}}});
  expect((await query(a))[0].value).toBe(400);
  await expect(update(a)).rejects.toThrow('VERSION_CONFLICT');
  expect((await query(b))[0].value).toBe(500);
});
const sale=JSON.stringify({updates:[money,tomatoes]});
async function trade(...answers:Parameters<typeof modelServer>){
  const model=await modelServer(...answers);
  const env=await service(model.url);
  const {call}=env;
  const path='/agent-definitions/items/narrative';
  await call(path,'PUT',{definition:narrative,expectedRevision:(await call(path)).revision});
  await call('/api-model-configs','POST',textConfig);
  await call('/worlds/import','POST',runCard());
  const {sessionId}=await call('/world-sessions','POST',choice);
  const s='/sessions/'+sessionId,runs=s+'/threads/main/runs',state=s+'/world/state/';
  const query=(runId?:string)=>call(state+'query','POST',{target:{scope:'run',runId},paths:['money',tomatoes.path]});
  const post=(input='交易')=>call(runs,'POST',{input},{'X-SR-Trace':'1'});
  const trace=async(id:string)=>{
    const path=s+'/traces/'+id;
    await expect.poll(async()=>(await call(path)).execution.pendingNodes).toBe(0);
    const timeline=await call(path);
    const hook=timeline.items.find((n:{meta:{name:string}})=>n.meta.name==='run.completed');
    const [child]=(await call(path+'/nodes/'+hook.nodeId)).children;
    return {timeline,child,payload:async(part:string)=>JSON.parse((await call(path+'/nodes/'+child.nodeId+'/payload?part='+part)).content)};
  };
  return {...env,model,query,post,s,runs,state,sessionId,trace};
}
it('blocks HTTP edits during narration and applies compatible rule changes on the next request',async()=>{
  const gate=response('finished'),none=()=>responseDone('{"updates":[]}');
  const {post,trace,query,model,state,call}=await trade(gate,none(),'ok',none());
  const request=post();
  try{
    await gate.received;
    const [{runId,version}]=await query();
    await expect(call(state+'update','POST',{target:{...target,runId,expectedVersion:version},updates:[money]}))
      .rejects.toThrow('THREAD_BUSY');
    expect((await query())[0]).toMatchObject({runId,version:1,value:500});
  }finally{gate.release();}
  await trace((await request).runId);
  const next=runCard();
  Object.assign(next.data.state.run[1]!,{description:'Updated amount',rules:{money:'Check receipt for {{user.name}}'}});
  const {conflict}=await call('/worlds/import','POST',next);
  const decision=JSON.stringify({action:'replace',token:conflict.token,targetId:'demo'});
  await call('/worlds/import?decision='+encodeURIComponent(decision),'POST',next);
  await trace((await post()).runId);
  expect(model.requests).toHaveLength(4);
  const context=model.requests[2]!.payload.messages.at(-2)!.content;
  expect(context).toContain('Updated amount');
  expect(context).toContain('Check receipt for Player');
  expect((await query())[0]).toMatchObject({version:1,value:500});
},16000);
it('settles a sale with exactly one extra request and one notification after commit across pages',async()=>{
  const gate=response(sale);
  const {s,request,query,post,model,trace,call,runs}=await trade('ok',gate,'ok',responseDone('{"updates":[]}'));
  const pages=await Promise.all([1,2].map(async()=>stream(await request(s+'/events'))));
  onTestFinished(async()=>{await Promise.all(pages.map(p=>p.cancel()));});
  const a=await post();
  expect(a.status).toBe('completed');
  await gate.received;
  expect(model.requests).toHaveLength(2);
  const [story,settle]=model.requests.map(r=>r.payload);
  expect(settle!.messages.slice(0,-2)).toEqual(story!.messages);
  expect(settle!.messages.at(-2)).toMatchObject({role:'assistant',content:'Okay'});
  expect(settle!.messages.at(-1)?.content).toContain('【本轮状态结算】');
  expect(settle!.messages.at(-1)?.content).toContain('\n{}\n');
  expect(story!.messages.at(-2)?.content).toContain('value: 500');
  expect(story!.messages.at(-2)?.content).toContain('count: 0');
  expect((await call(runs)).activeRunId).toBeNull();
  expect((await query())[0]).toMatchObject({value:500,runId:a.runId,version:1});
  gate.release();
  for(const page of pages){
    let n;
    do{n=await page.until('session.event');}while(n.provider!=='sillyrealms/world');
    expect(n).toMatchObject({event:'state.changed',data:{runId:a.runId,threadId:'main',payload:{scope:'run',version:2}}});
    expect(page.events.filter(e=>e.data.event==='run.completed')).toHaveLength(1);
  }
  expect(await query()).toMatchObject([{value:400,version:2},{value:10,version:2}]);
  const {child,payload,timeline}=await trace(a.runId);
  expect(timeline.execution.usage.totalTokens).toBe(12);
  expect(child.meta.childExecutionId).toBeTruthy();
  expect(await payload('settlement')).toMatchObject({result:'committed',version:2});
  expect(await payload('events')).toMatchObject({count:1});
  const b=await post();
  await trace(b.runId);
  expect(await query()).toMatchObject([{value:400,version:1,runId:b.runId},{value:10,version:1}]);
  expect(model.requests).toHaveLength(4);
},20000);
function responseDone(text:string){
  const reply=response(text);
  reply.release();
  return reply;
}
it('lets a later turn inherit the earlier snapshot while settlement is pending and keeps late results local',async()=>{
  const gate=response(sale);
  const {post,request,s,query,trace,model}=await trade('ok',gate,'ok',responseDone('{"updates":[]}'));
  const page=stream(await request(s+'/events'));
  const a=await post();
  await gate.received;
  await page.cancel();
  const b=await post();
  expect((await (await trace(b.runId)).payload('settlement')).result).toBe('unchanged');
  const reconnected=stream(await request(s+'/events'));
  onTestFinished(()=>reconnected.cancel());
  gate.release();
  const notice=await reconnected.until('session.event');
  expect(notice).toMatchObject({provider:'sillyrealms/world',data:{runId:a.runId,payload:{version:2}}});
  expect(await query(a.runId)).toMatchObject([{value:400,version:2},{value:10}]);
  expect(await query()).toMatchObject([{value:500,version:1,runId:b.runId},{value:0}]);
  expect(model.requests).toHaveLength(4);
},16000);
it.each(['delete','edit','replace'] as const)('rejects stale analysis after %s while keeping the story completed',async action=>{
  const gate=response(sale);
  const {post,query,trace,model,runs,call,state}=await trade('ok',gate);
  const a=await post();
  await gate.received;
  if(action==='delete')await call(runs+'/tail','DELETE');
  if(action==='edit')await call(state+'update','POST',{target:{scope:'run',runId:a.runId,expectedVersion:1},updates:[{path:'money',value:450}]});
  if(action==='replace'){
    const next=runCard();
    next.data.state.run[1]!.description='New rule';
    const {conflict}=await call('/worlds/import','POST',next);
    await call('/worlds/import?decision='+encodeURIComponent(JSON.stringify({action:'replace',token:conflict.token,targetId:'demo'})),'POST',next);
  }
  gate.release();
  const {timeline,payload}=await trace(a.runId);
  expect(timeline.execution.status).toBe('completed');
  expect((await payload('settlement')).reason).toBe(({delete:'RUN_DELETED',edit:'VERSION_CONFLICT',replace:'WORLD_CONFLICT'})[action]);
  expect((await query(a.runId))[0].value).toBe(action==='edit'?450:action==='delete'?null:500);
  expect(model.requests).toHaveLength(2);
},15000);
it.each(['bad','fenced','extra','path','range','tool','length'] as const)('rejects %s analysis without retry or partial write',async kind=>{
  const output={bad:'bad',fenced:'```'+sale+'```',extra:'{"updates":[],"other":true}',path:JSON.stringify({updates:[money,{...tomatoes,reason:'test'}]}),
    range:JSON.stringify({updates:[tomatoes,{path:'money',value:-1}]}),tool:'',length:sale};
  const reply=response(output[kind],kind==='length'?'length':'stop');reply.release();
  const {post,query,model,trace}=await trade('ok',kind==='tool'?'tool':reply);
  const a=await post();
  const {payload}=await trace(a.runId);
  expect((await payload('settlement')).result).toBe('failed');
  expect(await query()).toMatchObject([{value:500,version:1},{value:0,version:1}]);
  expect(model.requests).toHaveLength(2);
},12000);


it('only describes roots changed since admission, retains a committed batch when delivery fails',async()=>{
  const {run,params,row,thread,t,requests}=await story();
  params.during=q=>{
    if(q.phase==='initial'){
      if(!q.executionId)throw Error('EXPECTED_RUN');
      const rows=thread.runData(t,q.executionId,'world');
      const {values}=JSON.parse(JSON.stringify(rows.get('state')!.value));
      rows.set('state',{values:{...values,money:400}},1);
    }
  };
  params.analysis=JSON.stringify({updates:[tomatoes]});
  let deliveries=0;
  params.notify=()=>{deliveries++;throw Error('unavailable');};
  const a=await run();
  await expect.poll(()=>deliveries).toBe(1);
  expect(a.status).toBe('completed');
  expect(row(a.runId)).toMatchObject({version:3,value:{values:{money:400,bag:{items:[{count:10}]}}}});
  const instruction=requests.at(-1)!.messages.at(-1)!.content;
  expect(instruction).toContain('money: 400');
  expect(instruction).not.toContain('bag:');
  expect(requests).toHaveLength(2);
});
it('sends no analysis when over budget and does not reset state',async()=>{
  const {definition,requests,row,run,remove}=await story();
  definition.tools=[];
  definition.context.maxContextTokens=550;
  const a=await run('input');
  expect(a.status).toBe('completed');
  await new Promise<void>(resolve=>setImmediate(resolve));
  await remove();
  expect(requests.map(q=>q.phase)).toEqual(['initial']);
  expect(row(a.runId)).toMatchObject({version:1});
});

it('persists one completed result offline and never repeats analysis or delivery after reopening',async()=>{
  const {server,options,s,model,post,trace}=await trade('ok',responseDone(sale));
  const a=await post();
  await trace(a.runId);
  await server.close();
  const next=await service(model.url,true,undefined,undefined,options);
  const watch=stream(await next.request(s+'/events'));
  onTestFinished(()=>watch.cancel());
  const fields=await next.call(s+'/world/state/query','POST',{target,paths:['money',tomatoes.path]});
  expect(fields).toMatchObject([{value:400,runId:a.runId,version:2},{value:10}]);
  await next.call(s+'/threads/main/runs');
  await next.call(s+'/world/state/update','POST',{target:{scope:'session'},updates:[{path:'hp',value:3}]});
  expect(await watch.until('session.event')).toMatchObject({provider:'platform',event:'state.changed'});
  expect(model.requests).toHaveLength(2);
},15000);
it('does not schedule settlement or retain a draft when admission fails',async()=>{
  const {db,run,thread,t,requests}=await story();
  db.exec("CREATE TRIGGER reject_run AFTER INSERT ON run_data BEGIN SELECT RAISE(ABORT,'REJECT_WRITE'); END");
  await expect(run()).rejects.toThrow('REJECT_WRITE');
  expect(thread.runs(t).items).toHaveLength(1);
  expect(db.prepare('SELECT version FROM run_data').all()).toHaveLength(1);
  expect(requests).toHaveLength(0);
});
it('discards interrupted story analysis but retains the admitted values',async()=>{
  const {rt,row,requests}=await story();
  const a=await rt.run({input:'buy'},{accepted({runId}){void rt.stop('main',runId);}});
  expect(a.status).toBe('stopped');
  expect(row(a.runId)).toMatchObject({version:1,value:{values:{money:500}}});
  expect(requests.some(q=>q.phase==='direct')).toBe(false);
});
