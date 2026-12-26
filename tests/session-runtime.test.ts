import {expect,it} from 'vitest';
import {environment,input,stage,tools,observer} from './fixtures/session-sources.js';
import {textConfig} from './fixtures/model-credentials.js';

const config={agentId:'missing',apiModelConfigId:null,provider:{'a/b':{text:'大'.repeat(66000)}}};
it('creates atomically, checks real references, batches by source and validates opaque JSON',async()=>{
  const {db,sessions,thread,calls,runtime,events}=await environment();
  const t={sessionId:'second',threadId:'main'};
  for(let i=1;i<=3;i++){
    expect(()=>sessions.transaction(()=>{
      sessions.create({id:t.sessionId,runtimeConfig:config});
      if(i>1) thread.create(t);
      if(i>2) thread.seed(t,{agentId:'story',content:'once'});
      throw Error('rollback');
    })).toThrow('rollback');
    expect(()=>sessions.get(t.sessionId)).toThrow();
  }
  expect(()=>sessions.create({id:'bad',runtimeConfig:{...config,apiModelConfigId:'unknown'}})).toThrow();
  for(const provider of [JSON.parse('{"__proto__":{}}'),{bad:{constructor:true}},{bad:{n:NaN}},{bad:{c:()=>1}}])
    expect(()=>sessions.create({id:'bad',runtimeConfig:{...config,provider}})).toThrow();
  sessions.create({id:t.sessionId,runtimeConfig:config});
  thread.create(t);
  expect(sessions.providerData('a/b',['s','second']).get('second')).toEqual(config.provider['a/b']);
  expect(sessions.providerData('a/b',['s']).size).toBe(0);
  expect(sessions.countByAgentId('missing')).toBe(1);
  for(const [expr,index] of [["json_extract(runtime_config,'$.agentId')",'idx_sessions_agent'],['model_ref','idx_sessions_model']])
    expect(JSON.stringify(db.prepare('EXPLAIN QUERY PLAN SELECT count(*) FROM sessions WHERE '+expr+'=?').all('test'))).toContain(index);
  const rt=runtime.getSessionRuntime(t.sessionId);
  expect(await rt.describe()).toMatchObject({effectiveAgentId:null,runtimeConfig:{agentId:'missing'},main:{tipEntryId:null,activeRun:null}});
  thread.seed(t,{agentId:'story',content:'once'});
  expect((await rt.describe()).main.latestRunId).toBeTruthy();
  expect(calls.concat(events.map(e=>e.name))).toEqual([]);
});
it('guards individual choices without replacing unrelated fields or filling an occupied model',async()=>{
  const {sessions,runtime,open,models,id,services}=await environment();
  const other=await models.create(textConfig);
  services.requireText=()=>({thinkingLevels:['high']});
  runtime.patch('s',{thinkingLevel:'high',expectedModelConfigId:id});
  expect(runtime.patch('s',{apiModelConfigId:other.id,expectedModelConfigId:id}).runtimeConfig.thinkingLevel).toBeNull();
  expect(runtime.patch('s',{onlyIfModelUnset:true}).runtimeConfig.apiModelConfigId).toBe(other.id);
  expect(sessions.usesModel(other.id)).toBe(true);
  await expect(models.remove(other.id)).rejects.toThrow('MODEL_IN_USE');

  runtime.patch('s',{agentId:'other',expectedAgentId:'story'});
  runtime.patch('s',{title:'label'});
  runtime.patch('s',{fontSize:17});
  expect(open().target.runtimeConfig).toMatchObject({agentId:'other',fontSize:17});
  expect(sessions.get('s').title).toBe('label');
  expect(()=>runtime.patch('s',{agentId:'story',expectedAgentId:'story'})).toThrow('CONFIG_CONFLICT');
  expect(()=>runtime.patch('s',{apiModelConfigId:id,expectedModelConfigId:id})).toThrow('CONFIG_CONFLICT');
  expect(()=>runtime.patch('s',JSON.parse('{"provider":{}}'))).toThrow();
});
it('prepares static directories once in registration order and isolates an invalid source in full',async()=>{
  const {runtime,source,sessions,thread,vault,calls}=await environment();
  sessions.create({id:'auto',runtimeConfig:config});
  thread.create({sessionId:'auto',threadId:'main'});
  const open=()=>runtime.getSessionRuntime('auto');
  const register=(id:string,name:string)=>runtime.register(id,{source:{...source(id,[]),
    async readUI(t){
      calls.push('ui:'+id);
      if(!Object.isFrozen(t.runtimeConfig.provider['a/b'])) throw Error('missing data');
      if(id==='zz')await Promise.resolve();
      return {ui:stage(name)};
    },async components(_,items){return items.map(c=>({...c,files:{[c.path]:'source'}}));}}});
  register('zz','Zoo');register('b','Alpha');const revoke=register('a','Alpha');
  for(const [id,components] of [['missing',[]],['duplicate',[...stage('a').components,...stage('a').components]]] as const)
    runtime.register(id,{source:{...source(id,[]),readUI:()=>({ui:{...stage(id),components:[...components]}})}});
  const before=sessions.get('auto').updatedAt;
  expect(open().describe()).not.toHaveProperty('ui');
  expect(calls).toEqual([]);
  const view=await open().prepare();
  expect(Object.keys(view.ui)).toEqual(['zz','b','a']);
  expect(view.uiErrors.map(e=>e.providerId).sort()).toEqual(['duplicate','missing']);
  expect(sessions.get('auto').updatedAt).toBe(before);
  expect(await open().components('a',view.ui.a!.components)).toHaveLength(1);
  expect(calls).toEqual(['ui:zz','ui:b','ui:a']);
  const target={providerId:'a',id:'button'};
  runtime.patch('auto',{ui:{op:'component.enabled',target,enabled:false}});
  revoke();
  expect((await open().prepare()).ui.a).toBeUndefined();
  register('a','Zulu');
  const next=await open().prepare();
  expect(next.ui.a!.name).toBe('Zulu');
  expect(next.runtimeConfig.ui.components.at(-1)).toEqual({...target,enabled:false});
  expect(vault.reads).toBe(0);
});
const base=['demo/p1','demo/p2'],all=[...base,'demo/p3'],names=['t1','t3','t4'];
it.each([
  {preset:base,original:tools.slice(0,2),options:{},bind:base,context:base,supply:base,names:names.slice(0,2)},
  {preset:base,original:tools,options:{},bind:all,context:base,supply:all,names},
  {preset:base,original:tools,options:{tools:[]},bind:base,context:base,supply:[],names:[]},
  {preset:base,original:tools,options:{providers:['demo/p3']},bind:['demo/p3'],context:[],supply:['demo/p3'],names:['t4']},
  {preset:base,original:tools,options:{providers:[]},bind:[],context:[],supply:[],names:[]},
  {preset:['demo/p2'],original:tools,options:{},bind:['demo/p1','demo/p2','demo/p3'],context:['demo/p2'],supply:['demo/p1','demo/p2','demo/p3'],names},
])('selects providers and tools for $options and $preset',async row=>{
  const {add,runtime,source,open,order,definition,script,requests,thread,target}=await environment();
  add();
  for(let i=0;i<100;i++) runtime.register('d'+i,{source:source('d'+i,['t1'])});
  Object.assign(definition,{providers:row.preset,tools:row.original});
  const declared=row.names.map(name=>name+'_'+tools.find(t=>t.name===name)!.provider.replace('/','_'));
  script.push(...declared);
  await open().execute({...input,...row.options});
  expect(order('available')).toEqual(row.options.tools?.length===0?all:row.bind);
  expect(order('bind')).toEqual(row.bind);
  for(const method of ['variables','context']) expect(order(method)).toEqual(row.context);
  expect(order('tools')).toEqual(row.supply);
  expect(order('exec')).toEqual(row.names);
  expect(order('ui')).toEqual([]);
  expect(requests[0]?.tools.map(t=>t.name)).toEqual(declared);
  expect(thread.tip(target)).toBeNull();
});
it('skips disabled sources and denies fabricated identity, duplicate selections and privilege escalation',async()=>{
  const {add,open,runtime,order,requests,target,thread}=await environment();
  add()[1]!();
  await open().execute(input);
  expect(order('bind')).toEqual(['demo/p1','demo/p3']);
  expect(requests[0]!.tools.map(t=>t.name)).toEqual(['t1_demo_p1','t4_demo_p3']);
  await expect(open().execute({...input,providers:['demo/p1','demo/p1']})).rejects.toThrow();
  await expect(open().execute({...input,...{pluginId:'evil'}})).rejects.toThrow();
  let allowed=true;
  const denied=runtime.getSessionRuntime('s',()=>{if(!allowed)throw Error('DENIED');});
  allowed=false;
  await expect(denied.run(input,observer)).rejects.toThrow('DENIED');
  expect(thread.tip(target)).toBeNull();
});
it('does not promote unselected tools or substitute identical names from other providers',async()=>{
  const {open,runtime,source,requests,definition}=await environment();
  const original=source('demo/p1',['t1']);
  const release=runtime.register('demo/p1',{source:{...original,bind(){return {provider:{id:'demo/p1',tools:()=>[]}};}}});
  runtime.register('demo/p2',{source:source('demo/p2',['t1'])});
  await open().execute(input);
  expect(requests[0]!.tools).toEqual([]);
  release();
  runtime.register('demo/p1',{source:original});
  definition.tools.push({provider:'demo/p2',name:'t1'});
  await open().execute(input);
  expect(requests[1]!.tools.map(t=>t.name)).toEqual(['t1_demo_p1','t1_demo_p2']);
  await expect(open().execute({...input,tools:[tools[0]!,tools[0]!]})).rejects.toThrow('DUPLICATE_DECLARATION');
});
it('omits inherited thinking for another model and preserves configured public parameters across sources',async()=>{
  const {services,runtime,sessions,thread,id,models,requests,source}=await environment();
  const other=await models.create(textConfig);
  sessions.create({id:'x',runtimeConfig:{agentId:'story',apiModelConfigId:id,thinkingLevel:'high',provider:{'other/key':{x:5}}}});
  thread.create({sessionId:'x',threadId:'main'});
  const p=source('demo/p1',[]);
  let data:unknown;
  runtime.register('demo/p1',{source:{...p,bind(t,b){data=t.runtimeConfig.provider['other/key'];return p.bind!(t,b);}}});
  const rt=runtime.getSessionRuntime('x');
  expect(Object.keys(rt).sort()).toEqual(['complete','components','describe','execute','prepare','run','stop','target']);
  await rt.execute({...input,modelConfigId:other.id});
  expect(requests[0]?.options.thinkingLevel).toBeUndefined();
  expect(data).toEqual({x:5});
  expect(JSON.stringify(rt.target)).not.toContain(textConfig.apiKey);
  services.requireAvailable=()=>{throw Error('PRESET_MISSING');};
  expect((await rt.describe()).effectiveAgentId).toBeNull();
  services.requireAvailable=()=>{};
  expect((await rt.describe()).effectiveAgentId).toBe('story');
});
