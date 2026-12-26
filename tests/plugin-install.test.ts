import {it,onTestFinished,expect,vi} from 'vitest';
import {start,type Running} from '@sillyrealms/server';
import {join} from 'node:path';
import {readdir,rename,writeFile} from 'node:fs/promises';
import {launch,service,sse,stream} from './fixtures/server.js';
import {manifest,pack,installZip} from './fixtures/plugins/index.js';
import {archive,releases} from './fixtures/plugins/github.js';

it('rejects direct upload and unsafe destinations, claims a pinned Release once, then switches channels',async()=>{
  const {state,requests,downloads,url}=releases();
  const {call,request}=await service();
  const inspect='/plugins/inspect',install='/plugins/install';
  expect((await request(install,'POST',await pack())).status).toBe(400);
  for(const address of ['http://github.com/a/b',url+'/tree/main',url+'?x=1',url+'#test','https://github.com:443/a/b',
    'https://github.com@localhost/a/b','https://github.com/a/..','https://github.com/a/%2f']){
    await expect(call(inspect,'POST',{url:address})).rejects.toThrow('GITHUB_INVALID_URL');
  }
  expect(requests).toHaveLength(0);
  state.code=404;
  await expect(call(inspect,'POST',{url})).rejects.toThrow('GITHUB_NO_RELEASE');
  state.code=200;
  state.draft=true;
  await expect(call(inspect,'POST',{url})).rejects.toThrow('GITHUB_NO_RELEASE');
  state.draft=false;state.prerelease=true;
  await expect(call(inspect,'POST',{url})).rejects.toThrow('GITHUB_NO_RELEASE');
  state.prerelease=false;state.tag='v9.1.2';
  await expect(call(inspect,'POST',{url})).rejects.toThrow('GITHUB_INVALID_TAG');
  state.tag='';state.version='1.0.0-beta.1';
  await expect(call(inspect,'POST',{url})).rejects.toThrow('GITHUB_INVALID_TAG');
  state.version='1.0.0';state.location='https://untrusted.example/file.zip';
  await expect(call(inspect,'POST',{url})).rejects.toThrow('GITHUB_REDIRECT');
  expect(requests.some(r=>r.includes('untrusted.example'))).toBe(false);
  state.location='';
  const preview=await call(inspect,'POST',{url:url+'.git'});
  expect(preview).toMatchObject({operation:'install',source:'github',repository:state.repo,commit:state.sha,notes:state.notes});
  const pinned=state.sha,n=requests.length;
  state.version='2.0.0';state.sha='2'.repeat(40);
  const claim={installId:preview.installId};
  const results=await Promise.all([request(install,'POST',claim),request(install,'POST',claim)]);
  expect(results.map(r=>r.status).sort()).toEqual([201,409]);
  expect(requests.length).toBe(n);
  expect(downloads).toHaveLength(1);
  expect(downloads[0]).toBeGreaterThan(0);
  const path='/plugins/'+state.id;
  const get=async()=>(await call('/plugins')).items.find((v:{id:string})=>v.id===state.id);
  expect(await get()).toMatchObject({version:'1.0.0',github:{commit:pinned}});
  const key={scope:'settings',scopeId:'',key:'theme'};
  await call(path+'/data/set','POST',{...key,value:'night'});
  await call(path+'/enabled','PATCH',{enabled:false});
  const next=await call(path+'/inspect','POST',{});
  expect(next.operation).toBe('upgrade');
  await call(install,'POST',{installId:next.installId});
  expect(await get()).toMatchObject({enabled:false,version:'2.0.0',source:'github'});
  expect(await call(path+'/update')).toBeNull();
  state.repositoryId++;
  await expect(call(path+'/inspect','POST',{})).rejects.toThrow('PLUGIN_ORIGIN_CONFLICT');
  state.repositoryId--;
  const local=await archive({'root/manifest.json':JSON.stringify({...state.manifest(),version:'1.0.0-rc.1'}),
    'root/components/Settings.tsx':'export default ()=>null;'});
  await expect(call(path+'/inspect','POST',local)).rejects.toThrow('PLUGIN_ORIGIN_CONFLICT');
  const change=await call(inspect,'POST',local);
  expect(change).toMatchObject({operation:'replace',versionChange:-1});
  await call(install,'POST',{installId:change.installId});
  expect(await get()).toMatchObject({enabled:false,source:'local',version:'1.0.0-rc.1'});
  expect((await get()).github).toBeUndefined();
  await call(path+'/enabled','PATCH',{enabled:true});
  expect(await call(path+'/data/get','POST',key)).toMatchObject({value:'night'});
  await call(path+'/enabled','PATCH',{enabled:false});
  await expect(call(path+'/inspect','POST',await pack())).rejects.toThrow('PLUGIN_ID_MISMATCH');
  state.repo='bob/demo';state.repositoryId++;
  await expect(call(inspect,'POST',{url:'https://github.com/'+state.repo})).rejects.toThrow('GITHUB_PLUGIN_ID_MISMATCH');
  expect(await get()).toMatchObject({enabled:false,source:'local',version:'1.0.0-rc.1'});
  state.repo=state.id;
  const another=await call(inspect,'POST',{url});
  expect(another.operation).toBe('replace');
  await call(install,'POST',{installId:another.installId});
  expect(await get()).toMatchObject({enabled:false,source:'github',github:{repository:state.repo}});
  await call(path+'/enabled','PATCH',{enabled:true});
  expect(await call(path+'/data/get','POST',key)).toMatchObject({value:'night'});
  expect(await call(path+'/update')).toBeNull();
});

it('expires, cancels and invalidates stale previews without changing the published package or a shared preset',async()=>{
  const {call,options}=await service();
  const zip=await pack(),preview=()=>call('/plugins/inspect','POST',zip);
  const confirm=(installId:string)=>call('/plugins/install','POST',{installId});
  const old=await preview();
  const clock=vi.spyOn(Date,'now').mockReturnValue(old.expiresAt);
  try{await expect(confirm(old.installId)).rejects.toThrow('PLUGIN_CONFIRMATION_EXPIRED');}finally{clock.mockRestore();}
  const cancelled=await preview();
  await call('/plugins/inspect/'+cancelled.installId,'DELETE');
  await expect(confirm(cancelled.installId)).rejects.toThrow('PLUGIN_CONFIRMATION_EXPIRED');
  const a=await preview(),b=await preview();
  await expect(preview()).rejects.toThrow('PLUGIN_INSTALL_BUSY');
  await confirm(a.installId);
  await expect(confirm(b.installId)).rejects.toThrow('PLUGIN_INSTALL_CONFLICT');
  const c=await preview();
  expect(c).toMatchObject({operation:'reinstall',preset:{revision:1}});
  const path='/agent-definitions/items/'+encodeURIComponent('plugin:'+manifest.id+'#story');
  const current=await call(path);
  await call(path,'PUT',{definition:{...current.definition,name:'Edited'},expectedRevision:current.revision});
  await expect(confirm(c.installId)).rejects.toThrow('PLUGIN_PRESET_CONFLICT');
  expect((await call(path)).definition.name).toBe('Edited');
  expect((await readdir(join(options.dataRoot,'plugins'))).filter(n=>n.startsWith('.install-'))).toEqual([]);
});

it('checks once on readiness, persists only the result, and uses the 24 hour cache even for disabled plugins',async()=>{
  const {state,requests,url}=releases();
  const options=await launch();
  let app:Running=await start(options);
  onTestFinished(()=>app.close());
  async function call(path:string,method='GET',data?:unknown){
    const response=await app.fetch(new Request(options.webOrigin+'/api/v1'+path,{method,headers:{'Content-Type':'application/json'},
      ...data!==undefined&&{body:JSON.stringify(data)}}));
    const result=JSON.parse(await response.text());
    if(!result.success)throw Error(result.errorCode);
    return result.data;
  }
  const path='/plugins/'+state.id;
  const target=async()=>(await call('/plugins')).items.find((row:{id:string})=>row.id===state.id);
  const {installId}=await call('/plugins/inspect','POST',{url});
  await call('/plugins/install','POST',{installId});
  await call(path+'/enabled','PATCH',{enabled:false});
  await app.close();
  requests.length=0;
  state.version='1.10.0';state.sha='a'.repeat(40);state.notes='New features';state.annotated=false;
  app=await start(options);
  expect(requests).toHaveLength(0);
  const notices=stream(await app.fetch(new Request(options.webOrigin+'/api/v1/plugins/updates')));
  expect(await notices.until('updates')).toEqual({count:0});
  app.ready();app.ready();
  expect(await notices.until('updates')).toEqual({id:state.id,count:1});
  await notices.cancel();
  await expect.poll(async()=>(await target()).github.status).toBe('available');
  const next=await call(path+'/update');
  expect(next).toMatchObject({notes:state.notes,version:state.version,commit:state.sha});
  expect(requests).toHaveLength(4);
  expect(requests.some(r=>r.includes('zipball')||r.includes('codeload.github.com'))).toBe(false);
  await call(path+'/enabled','PATCH',{enabled:true});
  expect(await call(path+'/update')).toEqual(next);
  await app.close();
  requests.length=0;
  app=await start(options);app.ready();
  expect((await target()).github.status).toBe('available');
  expect(await call(path+'/update')).toEqual(next);
  await app.close();
  expect(requests).toHaveLength(0);
  const clock=vi.spyOn(Date,'now').mockReturnValue(next.checkedAt+86_400_000);
  try{
    state.code=429;
    app=await start(options);app.ready();
    await expect.poll(async()=>(await target()).github.issue).toBe('GITHUB_RATE_LIMIT');
    expect(await call(path+'/update')).toEqual(next);
  }finally{clock.mockRestore();}
});

it('reports actual download progress and releases a cancelled inspection without publishing the package',async()=>{
  const {state,downloads,url}=releases();
  const {call,request,options}=await service();
  const inspect=async()=>stream(await request('/plugins/inspect','POST',{url},sse));
  let stopped=false;
  state.beforeDownload=signal=>new Promise((_,reject)=>{
    signal.addEventListener('abort',()=>{stopped=true;reject(signal.reason);},{once:true});
  });
  const pending=await inspect();
  expect(await pending.until('progress')).toEqual({phase:'checking'});
  expect(await pending.until('progress')).toEqual({phase:'downloading'});
  await pending.cancel();
  await expect.poll(()=>stopped).toBe(true);
  state.beforeDownload=undefined;
  const inspected=await inspect();
  const {installId}=await inspected.until('result');
  expect(inspected.events.filter(e=>e.event==='progress').map(e=>e.data)).toEqual([
    {phase:'checking'},{phase:'downloading'},{phase:'downloading',bytes:downloads[0]},{phase:'verifying'},
  ]);
  expect((await call('/plugins')).items.some((p:{id:string})=>p.id===state.id)).toBe(false);
  await call('/plugins/inspect/'+installId,'DELETE');
  expect((await readdir(join(options.dataRoot,'plugins'))).filter(name=>name.startsWith('.install-'))).toEqual([]);
});

it('rechecks the repository and tag, reuses the verified manifest only for its commit and verifies the ZIP',async()=>{
  const {state,requests,url}=releases();
  const first=await service();
  const {installId}=await first.call('/plugins/inspect','POST',{url});
  await first.call('/plugins/install','POST',{installId});
  await first.server.close();
  state.annotated=false;state.sha='d'.repeat(40);state.version='1.1.0';
  const {call}=await service(undefined,true,undefined,undefined,first.options);
  const path='/plugins/'+state.id;
  await expect.poll(()=>call(path+'/update')).toMatchObject({commit:state.sha});
  requests.length=0;
  const next=await call(path+'/inspect','POST',{});
  expect(next).toMatchObject({operation:'upgrade',commit:state.sha});
  const base='https://api.github.com/repos/'+state.repo;
  expect(requests).toEqual([base,base+'/releases/latest',base+'/git/ref/tags/v1.1.0',
    'https://codeload.github.com/'+state.repo+'/legacy.zip/'+state.sha]);
  await call('/plugins/inspect/'+next.installId,'DELETE');
  state.repositoryId++;
  await expect(call(path+'/inspect','POST',{})).rejects.toThrow('PLUGIN_ORIGIN_CONFLICT');
  state.repositoryId--;
  state.archiveName='Changed';
  await expect(call(path+'/inspect','POST',{})).rejects.toThrow('PLUGIN_RELEASE_CONFLICT');
  state.archiveName='Memory';
  state.sha='e'.repeat(40);
  requests.length=0;
  const moved=await call(path+'/inspect','POST',{});
  expect(moved.commit).toBe(state.sha);
  expect(requests).toContain(base+'/contents/manifest.json?ref='+state.sha);
  await call('/plugins/install','POST',{installId:moved.installId});
  expect(requests).toHaveLength(5);
});

it('discards delayed update results after a local replacement',async()=>{
  const {state,url,requests}=releases();
  const {options,call,server}=await service();
  const {installId}=await call('/plugins/inspect','POST',{url});
  await call('/plugins/install','POST',{installId});
  await server.close();
  let release!:()=>void;
  const gate=new Promise<void>(resolve=>release=resolve);
  requests.length=0;
  state.delay=()=>gate;
  const second=await service(undefined,true,undefined,undefined,options);
  await installZip(second.call,await pack({...manifest,id:state.id}));
  release();
  await expect.poll(()=>requests.at(-1)).toContain('/contents/manifest.json');
  expect(await second.call('/plugins/'+state.id+'/update')).toBeNull();
  expect((await second.call('/plugins')).items.some((v:{source:string})=>v.source==='github')).toBe(false);
});

it('limits ambiguous and oversize archives and runs untrusted scripts only after confirmation',async()=>{
  const {call,options}=await service();
  const inspect=(zip:Buffer)=>call('/plugins/inspect','POST',zip);
  for(const files of [
    {'a/manifest.json':'{}','b/manifest.json':'{}'},
    {'a/manifest.json':'{}','extra.txt':'unexpected'},
    {'a/b/manifest.json':'{}'},
    {'manifest.json':'{}','other/manifest.json':'{}'},
  ])await expect(inspect(await archive(files))).rejects.toThrow('INVALID_PLUGIN_PACKAGE');
  await expect(inspect(await archive({'manifest.json':' '.repeat(256*1024+1)}))).rejects.toThrow('PLUGIN_SIZE_LIMIT');
  await installZip(call,await pack());
  const before=await call('/plugins');
  const {installId}=await inspect(await pack({...manifest,version:'1.1.0'},'(()=>{throw Error("BROKEN")})()'));
  expect(await call('/plugins')).toEqual(before);
  await expect(call('/plugins/install','POST',{installId})).rejects.toThrow();
  expect(await call('/plugins')).toEqual(before);
  expect((await readdir(join(options.dataRoot,'plugins'))).some(n=>n.startsWith('.install-'))).toBe(false);
});

it('cancels the online check on close and frees unclaimed packages',async()=>{
  const {state,url}=releases();
  const {call,server,options}=await service();
  const preview=await call('/plugins/inspect','POST',{url});
  await call('/plugins/install','POST',{installId:preview.installId});
  const stale=await call('/plugins/inspect','POST',await pack());
  await server.close();
  expect((await readdir(join(options.dataRoot,'plugins'))).some(n=>n.startsWith('.install-'))).toBe(false);
  let cancelled=false,started=false;
  state.delay=signal=>new Promise((_,reject)=>{
    started=true;
    signal.addEventListener('abort',()=>{cancelled=true;reject(signal.reason);},{once:true});
  });
  const next=await service(undefined,true,undefined,undefined,options);
  await expect.poll(()=>started).toBe(true);
  await expect(next.call('/plugins/install','POST',{installId:stale.installId})).rejects.toThrow('PLUGIN_CONFIRMATION_EXPIRED');
  await next.server.close();
  expect(cancelled).toBe(true);
});

it('reports incompatible releases for damaged installations and checks them without running or downloading code',async()=>{
  const {state,url,requests}=releases();
  const {call,options,server}=await service();
  const {installId}=await call('/plugins/inspect','POST',{url});
  await call('/plugins/install','POST',{installId});
  await server.close();
  const dir=join(options.dataRoot,'plugins',state.id,state.version);
  await writeFile(join(dir,'manifest.json'),'broken');
  state.specVersion='0.2';state.version='1.1.0';state.sha='d'.repeat(40);
  requests.length=0;
  const next=await service(undefined,true,undefined,undefined,options);
  const row=async()=>(await next.call('/plugins')).items.find((item:{id:string})=>item.id===state.id);
  await expect.poll(async()=>(await row()).github.status).toBe('incompatible');
  expect(await row()).toMatchObject({source:'github',error:'PLUGIN_LOAD_FAILED',instanceId:null});
  expect(requests).toHaveLength(5);
  await expect(next.call('/plugins/'+state.id+'/inspect','POST',{})).rejects.toThrow('PLUGIN_INCOMPATIBLE');
  expect(requests.some(r=>r.includes('zipball')||r.includes('codeload.github.com'))).toBe(false);
  await next.server.close();
  requests.length=0;
  const offline=await service(undefined,true,undefined,undefined,options);
  expect(await offline.call('/plugins/'+state.id+'/update')).toMatchObject({version:state.version,specVersion:'0.2'});
  expect(requests).toHaveLength(0);
});

it('restores the published files and keeps the private data when a staged directory disappears during reinstallation',async()=>{
  const {call,options,server}=await service();
  const zip=await pack();
  await installZip(call,zip);
  const before=await call('/plugins');
  const target='/plugins/'+manifest.id;
  const addr={scope:'settings',scopeId:'',key:'demo'};
  await call(target+'/data/set','POST',{...addr,value:42});
  const {installId}=await call(target+'/inspect','POST',zip);
  const dir=join(options.dataRoot,'plugins');
  const temp=(await readdir(dir)).find(n=>n.startsWith('.install-'))!;
  await rename(join(dir,temp,'contents'),join(dir,temp,'interrupted'));
  await expect(call('/plugins/install','POST',{installId})).rejects.toThrow('ENOENT');
  expect(await call('/plugins')).toEqual(before);
  expect(await call(target+'/data/get','POST',addr)).toMatchObject({value:42});
  await server.close();
  const next=await service(undefined,true,undefined,undefined,options);
  expect(await next.call(target+'/data/get','POST',addr)).toMatchObject({value:42});
});

it('accepts a pending preview across a same-commit cache write but rejects an intervening enable change',async()=>{
  const {state,url,requests}=releases();
  const {call,server,options}=await service();
  const {installId}=await call('/plugins/inspect','POST',{url});
  await call('/plugins/install','POST',{installId});
  await server.close();
  requests.length=0;
  let release!:()=>void;
  const gate=new Promise<void>(resolve=>release=resolve);
  state.delay=()=>gate;
  const next=await service(undefined,true,undefined,undefined,options);
  await expect.poll(()=>requests.length).toBe(2);
  state.delay=undefined;
  const path='/plugins/'+state.id;
  const row=async()=>(await next.call('/plugins')).items.find((item:{id:string})=>item.id===state.id);
  const instance=(await row()).instanceId;
  const pending=await next.call(path+'/inspect','POST',{});
  expect(pending.operation).toBe('reinstall');
  expect(requests).toHaveLength(8);
  expect(requests.at(-1)).toBe('https://codeload.github.com/'+state.repo+'/legacy.zip/'+state.sha);
  release();
  await expect.poll(async()=>(await row()).github.status).toBe('current');
  expect((await row()).instanceId).toBe(instance);
  expect(requests).toHaveLength(11);
  const accepted=await next.call('/plugins/install','POST',{installId:pending.installId});
  expect(accepted.item.instanceId).not.toBe(instance);
  expect(await next.call(path+'/update')).toBeNull();
  expect(requests).toHaveLength(11);
  const stale=await next.call(path+'/inspect','POST',{});
  await next.call(path+'/enabled','PATCH',{enabled:false});
  await expect(next.call('/plugins/install','POST',{installId:stale.installId})).rejects.toThrow('PLUGIN_INSTALL_CONFLICT');
  expect((await row()).enabled).toBe(false);
});

it.each([
  ['sillyrealms/plugin-vn','sillyrealms/vn','GITHUB_PLUGIN_ID_MISMATCH'],
  ['alice/vn','sillyrealms/vn','GITHUB_PLUGIN_ID_MISMATCH'],
  ['alice/vn','Alice/VN','GITHUB_PLUGIN_ID_MISMATCH'],
  ['alice/night.mode','alice/night.mode','GITHUB_PLUGIN_ID_MISMATCH'],
  ['sillyrealms/world','sillyrealms/world','BUILTIN_PLUGIN_PROTECTED'],
])('rejects %s claiming %s before requesting an archive',async(repo,id,code)=>{
  const {state,url,requests}=releases(repo);
  state.id=id;
  const {call}=await service();
  const previous=await call('/plugins');
  await expect(call('/plugins/inspect','POST',{url})).rejects.toThrow(code);
  expect(requests.some(r=>r.includes('/zipball/')||r.includes('codeload.github.com'))).toBe(false);
  expect(await call('/plugins')).toEqual(previous);
});

it('uses the canonical API name and treats independent releases under the platform owner as GitHub plugins',async()=>{
  const {state,url}=releases('sillyrealms/vn');
  state.fullName='SillyRealms/VN';
  const {call,server,options}=await service();
  const preview=await call('/plugins/inspect','POST',{url});
  expect(preview).toMatchObject({source:'github',repository:state.fullName,manifest:{id:state.id}});
  await call('/plugins/install','POST',{installId:preview.installId});
  const path='/plugins/'+state.id;
  await call(path+'/enabled','PATCH',{enabled:false});
  await server.close();
  const app=await service(undefined,true,undefined,undefined,options);
  const row=async()=>(await app.call('/plugins')).items.find((item:{id:string})=>item.id===state.id);
  await expect.poll(async()=>(await row()).github.status).toBe('current');
  expect(await row()).toMatchObject({source:'github',enabled:false,github:{repository:state.fullName}});
  state.fullName=state.repo;
  const next=await app.call(path+'/inspect','POST',{});
  expect(next.operation).toBe('reinstall');
  await app.call('/plugins/inspect/'+next.installId,'DELETE');
  state.repositoryId++;
  await expect(app.call(path+'/inspect','POST',{})).rejects.toThrow('PLUGIN_ORIGIN_CONFLICT');
  const replacement=await app.call('/plugins/inspect','POST',{url});
  expect(replacement.operation).toBe('replace');
  await app.call(path+'/uninstall','POST',{installationRevision:(await row()).installationRevision,deleteData:false});
  expect(await row()).toBeUndefined();
});

it.each([
  ['renamed',{fullName:'alice/renamed'},'PLUGIN_ORIGIN_CONFLICT'],
  ['transferred',{fullName:'bob/demo'},'PLUGIN_ORIGIN_CONFLICT'],
  ['recreated',{repositoryId:9876},'PLUGIN_ORIGIN_CONFLICT'],
  ['misidentified',{id:'bob/demo'},'GITHUB_PLUGIN_ID_MISMATCH'],
] as const)('blocks both startup checks and targeted updates for a %s repository or release',async(_,change,code)=>{
  const {state,url,requests}=releases();
  const {call,server,options}=await service();
  const {installId}=await call('/plugins/inspect','POST',{url});
  await call('/plugins/install','POST',{installId});
  await server.close();
  requests.length=0;
  const id=state.id,path='/plugins/'+id;
  Object.assign(state,change,{version:'1.1.0',sha:'2'.repeat(40)});
  const app=await service(undefined,true,undefined,undefined,options);
  const row=async()=>(await app.call('/plugins')).items.find((item:{id:string})=>item.id===id);
  await expect.poll(async()=>(await row()).github.issue).toBe(code);
  await expect(app.call(path+'/inspect','POST',{})).rejects.toThrow(code);
  expect(await row()).toMatchObject({source:'github',enabled:true,version:'1.0.0',error:null,github:{repository:id}});
  expect(await app.call(path+'/update')).toBeNull();
  expect(requests.some(r=>r.includes('/zipball/')||r.includes('codeload.github.com'))).toBe(false);
});
