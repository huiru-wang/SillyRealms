import {it,expect} from 'vitest';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {readdir,rm,writeFile} from 'node:fs/promises';
import {service,stream} from './fixtures/server.js';
import {id,manifest,pack,installZip} from './fixtures/plugins/index.js';
import {releases} from './fixtures/plugins/github.js';

const path='/plugins/'+id;
const preset='/agent-definitions/items/'+encodeURIComponent('plugin:'+id+'#story');
const key={scope:'settings',scopeId:'',key:'theme'};
type Row={id:string;installationRevision:string};
type Call=Awaited<ReturnType<typeof service>>['call'];
async function get(call:Call,plugin=id){
  return (await call('/plugins')).items.find((row:Row)=>row.id===plugin);
}
const remove=(call:Call,installationRevision:string,deleteData=false,plugin=id)=>
  call('/plugins/'+plugin+'/uninstall','POST',{installationRevision,deleteData});

it('uninstalls without sweeping sessions, clears missing UI on prepare and preserves presets and private data across restart',async()=>{
  const {call,setup,server,options}=await service();
  const {session}=await setup();
  const rule={id:'demo',name:'Rule',description:'Text',pattern:'hi',roles:['assistant'],replacement:{type:'markdown',text:'Hi'}};
  const zip=await pack({...manifest,ui:{...manifest.ui,messageRules:[rule]}});
  await installZip(call,zip);
  const {installationRevision}=await get(call);
  const selected=await call(preset);
  const copy=await call(preset+'/copy','POST',{definition:{...selected.definition,plugins:{[id]:{enabled:false}}}});
  const copyPath='/agent-definitions/items/'+encodeURIComponent(copy.definition.id);
  const view=await call(session+'/ui/prepare','POST',{});
  const {version,components}=view.ui[id];
  const [file]=await call(session+'/providers/components','POST',{providerId:id,version,components});
  const headers={'X-SR-Binding':file.binding.token};
  await expect(call(path+'/uninstall','POST',{installationRevision,deleteData:true},headers)).rejects.toThrow('SESSION_FORBIDDEN');
  await call(path+'/data/set','POST',{...key,value:'private theme'});
  await call(session,'PATCH',{ui:{op:'component.enabled',target:{providerId:id,id:'demo'},enabled:false}});
  const before=await call(session);
  for(const list of ['components','messageRules'])expect(before.runtimeConfig.ui[list]).toContainEqual(expect.objectContaining({providerId:id}));
  await remove(call,installationRevision);
  expect(await get(call)).toBeUndefined();
  expect((await call('/agent-definitions/extensions')).providers.some((p:Row)=>p.id===id)).toBe(false);
  expect(await call(session)).toEqual(before);
  await expect(call(path+'/data/get','POST',key,headers)).rejects.toThrow();
  await expect(call(path+'/setting')).rejects.toThrow('PLUGIN_NOT_FOUND');
  const prepared=await call(session+'/ui/prepare','POST',{});
  expect(prepared.ui[id]).toBeUndefined();
  for(const list of ['components','messageRules']){
    expect(prepared.runtimeConfig.ui[list]).toEqual(before.runtimeConfig.ui[list].filter((p:{providerId:string})=>p.providerId!==id));
  }
  expect(await call(preset)).toMatchObject({definition:selected.definition,revision:selected.revision});
  expect((await call(copyPath)).definition).toEqual(copy.definition);
  await server.close();
  const root=join(options.dataRoot,'plugins');
  expect(await readdir(join(root,id))).not.toContain(manifest.version);
  expect((await readdir(root)).filter(n=>n.startsWith('.install-'))).toEqual([]);
  const next=await service(undefined,true,undefined,undefined,options);
  expect(await get(next.call)).toBeUndefined();
  const preview=await next.call('/plugins/inspect','POST',zip);
  expect(preview).toMatchObject({operation:'install',previous:null,versionChange:0,retainedData:true,preset:{revision:selected.revision}});
  expect(JSON.stringify(preview)).not.toContain('private theme');
  await next.call('/plugins/install','POST',{installId:preview.installId});
  expect(await get(next.call)).toMatchObject({enabled:true,source:'local'});
  expect(await next.call(path+'/data/get','POST',key)).toMatchObject({value:'private theme'});
  await expect(next.call(path+'/data/get','POST',key,headers)).rejects.toThrow();
  expect((await next.call(copyPath)).definition.plugins[id]).toEqual({enabled:false});
  expect((await next.call(session+'/ui/prepare','POST',{})).runtimeConfig.ui.components)
    .toContainEqual({providerId:id,id:'demo',enabled:true});
});

it('requires a fresh installation identity, protects builtins, invalidates candidates and clears all scopes only for the chosen plugin',async()=>{
  const {call}=await service();
  const zip=await pack();
  const other='demo/peer';
  await expect(remove(call,randomUUID(),true,'sillyrealms/world')).rejects.toThrow('BUILTIN_PLUGIN_PROTECTED');
  await installZip(call,zip);
  await installZip(call,await pack({...manifest,id:other}));
  const original=await get(call);
  const keys=[key,{...key,scope:'saves',scopeId:'s'}];
  for(const plugin of [id,other])for(const address of keys)
    await call('/plugins/'+plugin+'/data/set','POST',{...address,value:plugin});
  await installZip(call,zip);
  const {installationRevision}=await get(call);
  expect(installationRevision).not.toBe(original.installationRevision);
  await expect(remove(call,original.installationRevision,true)).rejects.toThrow('PLUGIN_UNINSTALL_CONFLICT');
  for(const body of [{deleteData:true},{installationRevision},{installationRevision,deleteData:'false'}]){
    await expect(call(path+'/uninstall','POST',body)).rejects.toThrow('INVALID_REQUEST');
  }
  const {installId}=await call(path+'/inspect','POST',zip);
  const unrelated=await call('/plugins/inspect','POST',await pack({...manifest,id:other}));
  await call(path+'/enabled','PATCH',{enabled:false});
  await remove(call,installationRevision,true);
  await expect(call('/plugins/install','POST',{installId})).rejects.toThrow('PLUGIN_CONFIRMATION_EXPIRED');
  await call('/plugins/install','POST',{installId:unrelated.installId});
  const next=await call('/plugins/inspect','POST',zip);
  expect(next).toMatchObject({operation:'install',retainedData:false});
  await call('/plugins/install','POST',{installId:next.installId});
  expect((await get(call)).enabled).toBe(true);
  for(const address of keys){
    expect(await call(path+'/data/get','POST',address)).toBeNull();
    expect(await call('/plugins/'+other+'/data/get','POST',address)).toMatchObject({value:other});
  }
  await expect(remove(call,installationRevision,true)).rejects.toThrow('PLUGIN_UNINSTALL_CONFLICT');
});

it.each(['broken','missing','not-directory'])('removes a %s installation without reading its manifest or executing a script',async defect=>{
  const {call,server,options}=await service();
  await installZip(call,await pack());
  await call(path+'/data/set','POST',{...key,value:'saved'});
  await server.close();
  const dir=join(options.dataRoot,'plugins',id,manifest.version);
  if(defect==='broken')await writeFile(join(dir,'manifest.json'),'broken');
  else{
    await rm(dir,{recursive:true});
    if(defect==='not-directory')await writeFile(dir,'damaged package');
  }
  const next=await service(undefined,true,undefined,undefined,options);
  const row=await get(next.call);
  expect(row.error).toBe('PLUGIN_LOAD_FAILED');
  await remove(next.call,row.installationRevision,true);
  expect(await get(next.call)).toBeUndefined();
  await installZip(next.call,await pack());
  expect(await next.call(path+'/data/get','POST',key)).toBeNull();
});

it('removes GitHub update eligibility and warns before a local package can read retained data',async()=>{
  const {state,url,requests}=releases();
  const {call,options,server}=await service();
  const preview=await call('/plugins/inspect','POST',{url});
  await call('/plugins/install','POST',{installId:preview.installId});
  await call('/plugins/'+state.id+'/data/set','POST',{...key,value:123});
  await server.close();
  state.sha='b'.repeat(40);state.version='1.2.0';
  const next=await service(undefined,true,undefined,undefined,options);
  await expect.poll(async()=>(await get(next.call,state.id)).github.status).toBe('available');
  const streamReader=stream(await next.request('/plugins/updates'));
  expect(await streamReader.until('updates')).toMatchObject({count:1});
  await remove(next.call,(await get(next.call,state.id)).installationRevision,false,state.id);
  expect(await streamReader.until('updates')).toEqual({id:state.id,count:0});
  await streamReader.cancel();
  await next.server.close();
  requests.length=0;
  const last=await service(undefined,true,undefined,undefined,options);
  const local=await last.call('/plugins/inspect','POST',await pack({...manifest,id:state.id}));
  expect(local).toMatchObject({operation:'install',previous:null,retainedData:true,source:'local'});
  await last.call('/plugins/install','POST',{installId:local.installId});
  expect(await last.call('/plugins/'+state.id+'/data/get','POST',key)).toMatchObject({value:123});
  expect(requests).toEqual([]);
});

it('cancels an in-flight check without allowing stale data or notifications to reach a fresh installation',async()=>{
  const {state,url}=releases();
  const {options,call,server}=await service();
  const preview=await call('/plugins/inspect','POST',{url});
  await call('/plugins/install','POST',{installId:preview.installId});
  await server.close();
  let started=false,aborted=false;
  state.delay=signal=>new Promise((_,reject)=>{
    started=true;
    signal.addEventListener('abort',()=>{aborted=true;reject(signal.reason);},{once:true});
  });
  const next=await service(undefined,true,undefined,undefined,options);
  await expect.poll(()=>started).toBe(true);
  const updates=stream(await next.request('/plugins/updates'));
  expect(await updates.until('updates')).toEqual({count:0});
  await remove(next.call,(await get(next.call,state.id)).installationRevision,false,state.id);
  expect(aborted).toBe(true);
  expect(await updates.until('updates')).toEqual({count:0,id:state.id});
  await installZip(next.call,await pack({...manifest,id:state.id}));
  expect(await updates.until('updates')).toEqual({count:0,id:state.id});
  expect(await next.call('/plugins/'+state.id+'/update')).toBeNull();
  expect(await get(next.call,state.id)).toMatchObject({source:'local',enabled:true});
  await updates.cancel();
});
