import {expect,it} from 'vitest';
import {environment,stage} from './fixtures/session-sources.js';
import {service} from './fixtures/server.js';
import {installZip,pack,manifest} from './fixtures/plugins/index.js';
import {author} from './fixtures/extensions/index.js';

it('checks SQLite shape, rejects corrupt selections, never rewrites invalid JSON or touches activity',async()=>{
  const {db,sessions,open,runtime,source,events}=await environment();
  const before=sessions.get('s'),initial=before.runtimeConfig;
  const update=(raw:unknown)=>db.prepare("UPDATE sessions SET runtime_config=? WHERE id='s'").run(JSON.stringify(raw));
  for(const patch of [{ui:undefined},{ui:{}},{ui:{components:[],messageRules:null}},{stage:null}]){
    expect(()=>update({...initial,...patch})).toThrow();
  }
  const row={providerId:'p',id:'button',enabled:true};
  for(const components of [[row,row],[{...row,id:' '}],[{...row,name:'extra'}],[{...row,enabled:1}],[{...row,providerId:' p'}]]){
    update({...initial,ui:{components,messageRules:[]}});
    expect(()=>open()).toThrow('INVALID_SESSION_CONFIG');
    expect(()=>runtime.patch('s',{fontSize:15})).toThrow('INVALID_SESSION_CONFIG');
  }
  update(initial);
  runtime.register('p',{source:source('p',[])});
  const writes=()=>db.prepare('SELECT total_changes() AS n').get()!.n;
  const first=await open().prepare(),n=writes();
  expect(first.runtimeConfig.ui.components).toEqual([row]);
  await open().prepare();
  runtime.patch('s',{ui:{op:'component.enabled',target:{providerId:'p',id:'button'},enabled:true}});
  expect(writes()).toBe(n);
  expect(events).toEqual([]);
  expect(sessions.get('s')).toEqual({...before,runtimeConfig:first.runtimeConfig});
});
it('stores only the session observation preference, independently of UI, runtime targets and activity',async()=>{
  const {db,sessions,open,runtime,source,events}=await environment();
  const writes=()=>db.prepare('SELECT total_changes() AS n').get()!.n;
  const before=sessions.get('s'),initial=writes();
  expect(before.observationEnabled).toBe(false);
  expect((await open().prepare()).observationEnabled).toBe(false);
  runtime.patch('s',{observationEnabled:false});
  expect(writes()).toBe(initial);
  runtime.patch('s',{observationEnabled:true});
  const after=writes();
  expect(sessions.get('s')).toEqual({...before,observationEnabled:true});
  expect(open().target.runtimeConfig).toEqual(before.runtimeConfig);
  expect(open().describe()).not.toHaveProperty('observationEnabled');
  runtime.patch('s',{observationEnabled:true});
  expect(writes()).toBe(after);
  runtime.register('p',{source:source('p',[])});
  expect((await open().prepare()).observationEnabled).toBe(true);
  expect(sessions.get('s').updatedAt).toBe(before.updatedAt);
  expect(events).toEqual([]);
  runtime.patch('s',{fontSize:18});
  const saved=sessions.get('s');
  expect(saved.observationEnabled).toBe(true);
  runtime.patch('s',{observationEnabled:false});
  expect(sessions.get('s')).toEqual({...saved,observationEnabled:false});
  db.prepare("UPDATE sessions SET runtime_config=json_set(runtime_config,'$.observationEnabled',1) WHERE id='s'").run();
  expect(()=>open()).toThrow('INVALID_SESSION_CONFIG');
});
it('defaults missing story preferences and saves only explicit changes outside runtime and activity',async()=>{
  const {db,sessions,open,runtime,events}=await environment();
  const before=sessions.get('s');
  const writes=()=>db.prepare('SELECT total_changes() AS n').get()!.n;
  const initial=writes();
  expect(await open().prepare()).toMatchObject({storyAfterExpanded:true,storyRunAsideExpanded:false});
  runtime.patch('s',{storyAfterExpanded:true});
  runtime.patch('s',{storyRunAsideExpanded:false});
  expect(writes()).toBe(initial);
  runtime.patch('s',{storyAfterExpanded:false});
  runtime.patch('s',{storyRunAsideExpanded:true});
  expect(sessions.get('s')).toEqual({...before,storyAfterExpanded:false,storyRunAsideExpanded:true});
  expect(events).toEqual([]);
  expect(open().target.runtimeConfig).toEqual(before.runtimeConfig);
  expect(open().describe()).not.toHaveProperty('storyAfterExpanded');
  expect(open().describe()).not.toHaveProperty('storyRunAsideExpanded');
  runtime.patch('s',{fontSize:18});
  runtime.patch('s',{observationEnabled:true});
  expect(await open().prepare()).toMatchObject({storyAfterExpanded:false,storyRunAsideExpanded:true,observationEnabled:true});
});
it('preserves a broken source and ignores cancellations and deleted sessions before merge',async()=>{
  const {runtime,source,sessions,open}=await environment();
  const data=stage('ok');
  let invalid=false;
  runtime.register('p',{source:{...source('p',[]),readUI:()=>({ui:{...data,slots:invalid?[...data.slots,...data.slots]:data.slots}})}});
  await open().prepare();
  runtime.patch('s',{ui:{op:'component.enabled',target:{providerId:'p',id:'button'},enabled:false}});
  const saved=sessions.get('s');
  invalid=true;
  const bad=await open().prepare();
  expect(bad.ui).toEqual({});
  expect(bad.uiErrors).toEqual([{providerId:'p',kind:'source',code:'UI_SOURCE_FAILED'}]);
  expect(sessions.get('s')).toEqual(saved);
  invalid=false;
  expect((await open().prepare()).runtimeConfig).toEqual(saved.runtimeConfig);
  runtime.register('other',{source:source('other',[])});
  const stop=new AbortController(),pending=open().prepare(stop.signal);
  stop.abort();
  await expect(pending).rejects.toThrow();
  expect(sessions.get('s')).toEqual(saved);
  const late=open().prepare();
  sessions.remove('s');
  await expect(late).rejects.toThrow('SESSION_NOT_FOUND');
});
it('prepares via POST only and rejects forged declarations, identities and component credentials',async()=>{
  const {setup,request,call}=await service();
  const {session}=await setup(),path=session+'/ui/prepare';
  const rule={id:'item',name:'Rule',description:'Marks',pattern:'Hello',roles:['assistant'],replacement:{type:'markdown',text:'Hi'}};
  const target={providerId:manifest.id,id:'demo'};
  await installZip(call,await pack());
  const pkg=(id:string)=>author(id,undefined,'',{},undefined,{messageRules:[rule]});
  const ids=['test/a','test/b','test/c'];
  for(const id of ids)await installZip(call,await pkg(id));
  const base=await call(session);
  expect(base).not.toHaveProperty('ui');
  expect(base.runtimeConfig.ui).toEqual({components:[],messageRules:[]});
  expect((await request(path,'POST',{extra:true})).status).toBe(400);
  const view=await call(path,'POST',{}),source=view.ui[manifest.id];
  const [file]=await call(session+'/providers/components','POST',{providerId:manifest.id,version:source.version,components:source.components});
  const headers={'X-SR-Binding':file.binding.token},change={op:'component.enabled',target,enabled:false};
  expect((await request(path,'POST',{},headers)).status).toBe(403);
  expect((await request(session,'PATCH',{ui:change},headers)).status).toBe(403);
  expect((await request(session,'PATCH',{observationEnabled:true},headers)).status).toBe(403);
  for(const key of ['storyAfterExpanded','storyRunAsideExpanded']){
    expect((await request(session,'PATCH',{[key]:true},headers)).status).toBe(403);
    expect((await request(session,'PATCH',{[key]:1})).status).toBe(400);
    expect((await request(session,'PATCH',{[key]:false,fontSize:15})).status).toBe(400);
  }
  expect((await request(session,'PATCH',{observationEnabled:1})).status).toBe(400);
  expect((await request(session,'PATCH',{observationEnabled:true,fontSize:15})).status).toBe(400);
  const keys=ids.map(providerId=>({providerId,id:'item'}));
  for(const ui of [{...change,op:'rule.enabled'},{...change,expected:true},{...change,target:{...target,name:'x'}},
    {...change,target:keys[0]},{op:'rules.order',order:[keys[0],keys[1],keys[0]]},{op:'rules.order',order:keys.slice(1)}])
    expect((await request(session,'PATCH',{ui})).status).toBe(400);
  await call(session,'PATCH',{ui:change});
  await call(session,'PATCH',{ui:{op:'rule.enabled',target:keys[0],enabled:false}});
  await call('/plugins/test/b/enabled','PATCH',{enabled:false});
  expect((await call(path,'POST',{})).ui['test/b']).toBeUndefined();
  const order=keys.reverse();
  const saved=await call(session,'PATCH',{ui:{op:'rules.order',order}});
  const notice={providerId:'sillyrealms/world',id:'world-engine.state-notice',enabled:true};
  expect(saved.runtimeConfig.ui).toEqual({components:[notice,{...target,enabled:false}],messageRules:order.map((k,i)=>({...k,enabled:i!==2}))});
  await call('/plugins/test/b/enabled','PATCH',{enabled:true});
  expect((await call(path,'POST',{})).runtimeConfig).toEqual(saved.runtimeConfig);
  const legacy=await request('/plugins/inspect','POST',await pack({...manifest,ui:{...manifest.ui,stage:'Demo'}}));
  expect(await legacy.json()).toMatchObject({success:false,errorMessage:expect.stringContaining('manifest.json.ui.stage')});
  expect((await call(path,'POST',{})).ui[manifest.id].version).toBe(source.version);
},20000);

it.each([8,128])('reads each of %i sources once per prepare and writes only on a changed selection',async size=>{
  const {runtime,source,open,db}=await environment();
  const ids=Array.from({length:size},(_,i)=>'test/p'+i);
  const reads:string[]=[];
  let slotsRead=0;
  for(const id of ids)runtime.register(id,{source:{...source(id,[]),readUI(){
    reads.push(id);
    const data=stage(id);
    return {ui:{...data,slots:Array.from({length:4},(_,i)=>({...data.slots[0]!,get id(){slotsRead++;return 'slot'+i;}}))}};
  }}});
  const changes=()=>db.prepare('SELECT total_changes() AS n').get()!.n;
  const before=changes();
  for(let i=1;i<=2;i++){
    const view=await open().prepare();
    expect(reads.splice(0)).toEqual(ids);
    expect(view.runtimeConfig.ui.components).toHaveLength(size*4);
    expect(slotsRead).toBe(i*size*4);
    expect(changes()).toBe(Number(before)+1);
  }
});

it('keeps valid world contributions after an isolated stylesheet failure',async()=>{
  const {runtime,source,open}=await environment();
  const data=stage('Example','world');
  runtime.register('sillyrealms/world',{source:{...source('sillyrealms/world',[]),readUI:()=>({ui:data,styleFailed:true})}});
  const result=await open().prepare();
  expect(result.uiErrors).toEqual([{kind:'style',providerId:'sillyrealms/world',code:'STAGE_STYLE_FAILED'}]);
  expect(result.ui['sillyrealms/world']).toEqual(data);
  expect(result.runtimeConfig.ui.components).toEqual([{providerId:'sillyrealms/world',id:'button',enabled:true}]);
});

it('validates the story slots through plugin import and keeps the same component identity',async()=>{
  const {setup,call,request}=await service();
  const {session}=await setup();
  const item={id:'panel',slot:'story.after',name:'Notes',component:'Demo'};
  const zip=(slots:object[])=>pack({...manifest,ui:{...manifest.ui,slots}});
  for(const slots of [[item,item],[{...item,active:true}],[{...item,slot:'story.run.after'}],[{...item,component:'Missing'}]]){
    const response=await request('/plugins/inspect','POST',await zip(slots));
    expect(await response.json()).toMatchObject({success:false});
  }
  const slots=[item,{...item,id:'tail'},{...item,id:'companion',slot:'story.run.aside'}];
  await installZip(call,await zip(slots));
  const view=await call(session+'/ui/prepare','POST',{});
  expect(view.ui[manifest.id].slots).toEqual(slots);
  expect(view.runtimeConfig.ui.components).toEqual(expect.arrayContaining(
    slots.map(({id})=>({providerId:manifest.id,id,enabled:true}))));
});
