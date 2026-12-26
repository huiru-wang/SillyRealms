import {expect,it,vi} from 'vitest';
import {card,choice,json,world} from './fixtures/world.js';
import {fixture,textConfig,Vault} from './fixtures/model-credentials.js';
import {platformStream,service,sse} from './fixtures/server.js';

it('initializes only existing configuration IDs without requiring the catalog or credentials',async()=>{
  const {library,saves,sessions,models,deps,vault}=await world();
  await library.import(json(card()));
  const {id}=await models.create(textConfig);
  const catalog=vi.spyOn(deps.registry,'getModel').mockImplementation(()=>{throw Error('unexpected catalog access');});
  vault.failure=true;
  const create=(runtimeConfig={})=>sessions.get(saves.create({...choice,runtimeConfig}).sessionId).runtimeConfig;
  expect(create().apiModelConfigId).toBe(id);
  expect(create({apiModelConfigId:null}).apiModelConfigId).toBeNull();
  expect(create({apiModelConfigId:'missing',thinkingLevel:'high'})).toMatchObject({apiModelConfigId:null,thinkingLevel:null});
  expect(create({apiModelConfigId:id,thinkingLevel:'high'})).toMatchObject({apiModelConfigId:id,thinkingLevel:'high'});
  expect(catalog).not.toHaveBeenCalled();
  expect(vault.reads+vault.probes).toBe(0);
});

it('fills an empty selection only on entry and preserves an existing choice across default changes',async()=>{
  const credentials=new Vault();
  const {call}=await service(undefined,true,undefined,undefined,{credentials});
  await call('/worlds/import','POST',card());
  const {sessionId}=await call('/world-sessions','POST',choice);
  const prepare=(options={})=>call('/sessions/'+sessionId+'/ui/prepare','POST',options);
  expect((await prepare({enter:true})).runtimeConfig.apiModelConfigId).toBeNull();
  const {id}=await call('/api-model-configs','POST',textConfig);
  credentials.values.clear(); // Simulate a missing system credential without editing the connection.
  const other=await call('/api-model-configs','POST',{...textConfig,name:'Second'});
  expect((await prepare()).runtimeConfig.apiModelConfigId).toBeNull();
  expect((await prepare({enter:true})).runtimeConfig.apiModelConfigId).toBe(id);
  await call('/app-settings','PATCH',{defaultApiModelConfigId:other.id});
  expect((await prepare({enter:true})).runtimeConfig.apiModelConfigId).toBe(id);
  expect(await call('/api-model-configs/'+id+'/selection')).toEqual({name:textConfig.name,thinkingLevels:expect.any(Array)});
  expect(credentials.reads+credentials.probes).toBe(0);
});

it('keeps or replaces a saved key and rejects attempts to clear it through PATCH',async()=>{
  const credentials=new Vault();
  const {call,request}=await service(undefined,true,undefined,undefined,{credentials});
  const {id}=await call('/api-model-configs','POST',textConfig);
  const path='/api-model-configs/'+id;
  await call(path,'PATCH',{name:'Renamed'});
  expect([...credentials.values.values()]).toEqual([textConfig.apiKey]);
  for(const apiKey of [null,'','   ']){
    const response=await request(path,'PATCH',{name:'Invalid',apiKey});
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({errorCode:'INVALID_CONFIG'});
  }
  expect(await call(path)).toMatchObject({name:'Renamed',credentialStatus:'configured'});
  expect([...credentials.values.values()]).toEqual([textConfig.apiKey]);
  await call(path,'PATCH',{apiKey:'replacement-key'});
  expect([...credentials.values.values()]).toEqual(['replacement-key']);
});

it('previews and removes the exact default and session references, retaining history and unrelated settings',async()=>{
  const credentials=new Vault();
  const {call,request,setup}=await service(undefined,true,undefined,undefined,{credentials});
  const {session,sessionId,modelConfigId,runs}=await setup();
  const model='/api-model-configs/'+modelConfigId;
  const second=await call('/world-sessions','POST',{...choice,title:'Other',runtimeConfig:{thinkingLevel:'high',fontSize:19}});
  const other=await call('/api-model-configs','POST',{...textConfig,name:'Other model'});
  const independent=await call('/world-sessions','POST',{...choice,runtimeConfig:{apiModelConfigId:other.id}});
  const before=await call(runs);
  const preview=await call(model+'/references');
  expect(preview).toMatchObject({name:'Text',isDefault:true,hasOtherDefault:false});
  expect(preview.sessions).toHaveLength(2);
  expect(preview.sessions).toContainEqual({sessionId,title:'Start',worldName:'demo'});
  expect(preview.sessions).toContainEqual({sessionId:second.sessionId,title:'Other',worldName:'demo'});
  expect(JSON.stringify(preview)).not.toContain(textConfig.apiKey);
  expect((await request(model,'DELETE')).status).toBe(409);
  expect((await request(model,'DELETE',{expectedRevision:'invalid'})).status).toBe(400);
  expect(credentials.values.size).toBe(2);
  const stream=platformStream(await request(session+'/events','GET',undefined,sse));
  try{
    await call(model,'DELETE',{expectedRevision:preview.revision});
    expect(await stream.until('session.configuration.updated')).toMatchObject({sessionId});
  }finally{await stream.cancel();}
  expect(credentials.values.size).toBe(1);
  expect((await call('/app-settings')).defaultApiModelConfigId).toBeNull();
  expect((await call(session)).runtimeConfig.apiModelConfigId).toBeNull();
  expect((await call('/sessions/'+second.sessionId)).runtimeConfig).toMatchObject({apiModelConfigId:null,thinkingLevel:null,fontSize:19});
  expect((await call('/sessions/'+independent.sessionId)).runtimeConfig.apiModelConfigId).toBe(other.id);
  expect(await call(runs)).toEqual(before);
  expect((await request(model)).status).toBe(404);
  expect((await call(session+'/ui/prepare','POST',{enter:true})).runtimeConfig.apiModelConfigId).toBeNull();
});

it('detects a different session even at an unchanged count and applies a remaining default only on re-entry',async()=>{
  const {call,request,setup}=await service();
  const {session,modelConfigId}=await setup();
  const model='/api-model-configs/'+modelConfigId;
  const other=await call('/api-model-configs','POST',{...textConfig,name:'Next'});
  const preview=()=>call(model+'/references');
  const first=await preview();
  await call('/app-settings','PATCH',{defaultApiModelConfigId:other.id});
  expect((await request(model,'DELETE',{expectedRevision:first.revision})).status).toBe(409);
  const earlier=await preview();
  expect(earlier).toMatchObject({isDefault:false,hasOtherDefault:true});
  await call(session,'PATCH',{apiModelConfigId:other.id,expectedModelConfigId:modelConfigId});
  const {sessionId}=await call('/world-sessions','POST',{...choice,runtimeConfig:{apiModelConfigId:modelConfigId}});
  const stale=await request(model,'DELETE',{expectedRevision:earlier.revision});
  expect(stale.status).toBe(409);
  expect(await stale.json()).toMatchObject({errorCode:'MODEL_DELETE_CONFLICT'});
  const path='/sessions/'+sessionId+'/ui/prepare';
  expect((await call(path,'POST',{})).runtimeConfig.apiModelConfigId).toBe(modelConfigId);
  await call(model,'DELETE',{expectedRevision:(await preview()).revision});
  expect((await call(path,'POST',{})).runtimeConfig.apiModelConfigId).toBeNull();
  expect((await call(path,'POST',{enter:true})).runtimeConfig.apiModelConfigId).toBe(other.id);
});

it('checks access at preview and confirmation and never leaks protected session titles',async()=>{
  let allowed=true;
  const {call,request,setup}=await service(undefined,true,async()=>allowed);
  const {modelConfigId}=await setup();
  const model='/api-model-configs/'+modelConfigId;
  const preview=await call(model+'/references');
  allowed=false;
  const denied=await request(model+'/references');
  expect(denied.status).toBe(403);
  expect(await denied.text()).not.toContain('Start');
  expect((await request(model,'DELETE',{expectedRevision:preview.revision})).status).toBe(403);
  allowed=true;
  expect((await request(model+'/references','GET',undefined,{'X-SR-Binding':'invalid'})).status).toBe(403);
  expect(await call(model+'/references')).toEqual(preview);
});

it('rolls back all database changes before touching credentials when clearing references fails',async()=>{
  const {models,sessions,settings,vault,deps}=await fixture();
  const {id}=await models.create(textConfig);
  sessions.update('s',()=>({apiModelConfigId:id,thinkingLevel:'high'}));
  const before=sessions.get('s');
  const clear=deps.clearReferences;
  deps.clearReferences=key=>{clear(key);throw Error('interrupted');};
  await expect(models.remove(id,models.references(id).revision)).rejects.toThrow('interrupted');
  expect(sessions.get('s')).toEqual(before);
  expect(settings.get().defaultApiModelConfigId).toBe(id);
  expect((await models.details(id)).credentialStatus).toBe('configured');
  expect(vault.values.size).toBe(1);
});

it('distinguishes a failed credential cleanup after the deletion has committed',async()=>{
  const {models,sessions,settings,vault}=await fixture();
  const {id}=await models.create(textConfig);
  sessions.update('s',()=>({apiModelConfigId:id}));
  vault.failure=true;
  await expect(models.remove(id,models.references(id).revision)).rejects.toThrow('CREDENTIAL_DELETE_FAILED');
  expect(models.existingModelId(id)).toBeNull();
  expect(settings.get().defaultApiModelConfigId).toBeNull();
  expect(sessions.get('s').runtimeConfig.apiModelConfigId).toBeNull();
  expect(vault.values.size).toBe(1);
});
