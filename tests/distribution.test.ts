import {test,expect,onTestFinished} from 'vitest';
import {openDatabase} from '@sillyrealms/server/testing';
import {start} from '@sillyrealms/server';
import {writeFile,readFile,readdir,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {manifest,pack} from './fixtures/plugins/index.js';
import {releases} from './fixtures/plugins/github.js';
import {launch} from './fixtures/server.js';
import {textConfig} from './fixtures/model-credentials.js';

test('public embedding initializes standard first, holds exclusive ownership, preserves selections and closes twice',async()=>{
  const options=await launch();
  const server=await start(options);
  onTestFinished(server.close);
  const get=async(path:string,body?:object,method='PATCH')=>{
    const res=await server.fetch(new Request('http://localhost/api/v1/'+path,body?
      {method,body:JSON.stringify(body),headers:{'Content-Type':'application/json'}}:{}));
    return JSON.parse(await res.text()).data;
  };
  await expect(start(options)).rejects.toThrow('DATA_ROOT_BUSY');
  expect(await get('app-settings')).toMatchObject({defaultAgentId:'narrative',defaultApiModelConfigId:null});
  await get('app-settings',{locale:'ja'});
  const model=await get('api-model-configs',textConfig,'POST');
  expect(model.id).toBeTruthy();
  expect(JSON.stringify(model)).not.toContain(textConfig.apiKey);
  const db=await readFile(join(options.dataRoot,'application.sqlite'));
  expect(db.readUInt32BE(60)).toBe(7);
  expect(db.readUInt32BE(68)).toBe(0x53525633);
  expect(db.includes(textConfig.apiKey)).toBe(false);
  await Promise.all([server.close(),server.close()]);
  expect((await server.fetch(new Request('http://localhost/health'))).status).toBe(503);
  const next=await start(options);
  onTestFinished(next.close);
  const prefs=JSON.parse(await (await next.fetch(new Request('http://localhost/api/v1/app-settings'))).text()).data;
  expect(prefs).toMatchObject({locale:'ja',defaultApiModelConfigId:model.id});
});
test('foreign data roots and previous application IDs are never opened for writes',async()=>{
  const options=await launch();
  await mkdir(options.dataRoot);
  const other=join(options.dataRoot,'old.db');
  await writeFile(other,'unrelated data');
  await expect(start(options)).rejects.toThrow('FOREIGN_DATA_ROOT');
  const old=Buffer.alloc(512);
  old.writeUInt32BE(54,60);old.writeUInt32BE(0x53525632,68);
  const dest=join(options.dataRoot,'application.sqlite');
  await writeFile(dest,old);
  await expect(start(options)).rejects.toThrow('DATABASE_IDENTITY');
  expect(await readFile(dest)).toEqual(old);
  old.writeUInt32BE(1,60);old.writeUInt32BE(0x53525633,68);
  await writeFile(dest,old);
  await expect(start(options)).rejects.toThrow('DATABASE_IDENTITY');
  expect(await readFile(dest)).toEqual(old);
  expect((await readdir(options.dataRoot)).sort()).toEqual(['application.sqlite','old.db']);
  expect(await readFile(other,'utf8')).toBe('unrelated data');
});
test('startup after corrupt distribution releases database, no credential or model access',async()=>{
  const opt=await launch();
  const path=join(opt.distributionRoot,'manifest.json');
  const good=await readFile(path);
  await writeFile(path,'{"agents":[]}');
  await expect(start(opt)).rejects.toThrow('INVALID_STANDARD');
  await writeFile(path,JSON.stringify({...JSON.parse(good.toString()),plugins:[{id:'x/y',version:'1',file:'broken.zip'}]}));
  await mkdir(join(opt.distributionRoot,'plugins'));
  await writeFile(join(opt.distributionRoot,'plugins','broken.zip'),'zip');
  await expect(start(opt)).rejects.toThrow();
  expect(await readdir(opt.dataRoot)).not.toContain('.sr-v3.pid');
  await writeFile(path,good);
  await expect(start({...opt,stageOrigin:opt.webOrigin})).rejects.toThrow('INVALID_ORIGIN');
  await (await start(opt)).close();
  expect(opt.credentials).toMatchObject({reads:0,probes:0});
});

test.each([4,5,6])('refuses a real v%d database before writing to the isolated root',async version=>{
  const options=await launch();
  const root=options.dataRoot,file='application.sqlite';
  await mkdir(root);
  const db=openDatabase({root,file});
  db.exec('PRAGMA application_id=0x53525633; PRAGMA user_version='+version+';');
  db.close();
  const before=await readFile(join(root,file));
  expect(before.readUInt32BE(60)).toBe(version);
  await expect(start(options)).rejects.toThrow('DATABASE_IDENTITY');
  expect(await readFile(join(root,file))).toEqual(before);
  expect(await readdir(root)).toEqual([file]);
});

test('protects builtins and system presets across restarts while allowing custom choices',async()=>{
  const options=await launch();
  let server=await start(options);
  onTestFinished(()=>server.close());
  const api=async(path:string,method='GET',body?:object)=>{
    const res=await server.fetch(new Request('http://localhost/api/v1/'+path,{method,headers:{'content-type':'application/json'},
      ...body&&{body:JSON.stringify(body)}}));
    const reply=JSON.parse(await res.text());
    expect(reply.success).toBe(true);
    return reply.data;
  };
  const item='agent-definitions/items/narrative',id='sillyrealms/world';
  const reject=async(path:string,method:string,body:object,code:string)=>{
    const res=await server.fetch(new Request('http://localhost/api/v1/'+path,{method,headers:{'content-type':'application/json'},body:JSON.stringify(body)}));
    expect(res.ok).toBe(false);
    expect(await res.json()).toMatchObject({success:false,errorCode:code});
  };
  const first=await api(item);
  expect(first.requiredProviders).toEqual([id]);
  for(const choice of [{enabled:false},{context:false},{variables:false},{disabledTools:['read_materials']},{disabledSkills:['new']}]){
    const definition={...first.definition,plugins:{[id]:choice}};
    await reject(item,'PUT',{definition,expectedRevision:first.revision},'BUILTIN_PRESET_READONLY');
  }
  await reject('plugins/'+id+'/enabled','PATCH',{enabled:false},'BUILTIN_PLUGIN_PROTECTED');
  const definition={...first.definition,plugins:{[id]:{enabled:false}}};
  const copy=await api(item+'/copy','POST',{definition});
  expect(copy.source).toBe('user');
  await server.close();
  server=await start(options);
  const row={id,enabled:true,source:'builtin'};
  expect((await api('plugins')).items).toMatchObject([row]);
  expect((await api('agent-definitions/extensions')).providers).toMatchObject([row]);
  expect(await api(item)).toEqual(first);
  expect(await api('agent-definitions/items/'+copy.definition.id)).toMatchObject({source:'user',definition:{plugins:definition.plugins},requiredProviders:[]});
});

test('upgrades a shipped ZIP in place and protects both builtin implementations at public entry points',async()=>{
  const options=await launch(),root=options.distributionRoot;
  const id='sillyrealms/alpha',world='sillyrealms/world',file='alpha.zip';
  const path=join(root,'manifest.json'),base=JSON.parse(await readFile(path,'utf8'));
  await mkdir(join(root,'plugins'));
  const release=async(version:string)=>{
    await writeFile(join(root,'plugins',file),await pack({...manifest,id,version}));
    await writeFile(path,JSON.stringify({...base,plugins:[{id,version,file}]}));
  };
  await release('1.0.0');
  let app=await start(options);
  onTestFinished(()=>app.close());
  const request=async(path:string,method='GET',body?:object)=>{
    const zip=Buffer.isBuffer(body);
    const response=await app.fetch(new Request('http://localhost/api/v1/'+path,{method,
      headers:{'content-type':zip?'application/zip':'application/json'},
      ...body&&{body:zip?new Uint8Array(body):JSON.stringify(body)}}));
    return JSON.parse(await response.text());
  };
  const saved={scope:'settings',scopeId:'',key:'enabled'};
  const data='plugins/'+id+'/data/';
  expect(await request(data+'set','POST',{...saved,value:false})).toMatchObject({success:true});
  const item='agent-definitions/items/narrative';
  const {data:preset}=await request(item);
  for(const owner of [world,id]){
    const definition={...preset.definition,plugins:{[owner]:{variables:false}}};
    expect(await request(item,'PUT',{definition,expectedRevision:preset.revision})).toMatchObject({errorCode:'BUILTIN_PRESET_READONLY'});
    expect(await request('plugins/'+owner+'/enabled','PATCH',{enabled:false})).toMatchObject({errorCode:'BUILTIN_PLUGIN_PROTECTED'});
    const zip=await pack({...manifest,id:owner});
    expect(await request('plugins/inspect','POST',zip)).toMatchObject({errorCode:'BUILTIN_PLUGIN_PROTECTED'});
    expect(await request('plugins/install','POST',zip)).toMatchObject({errorCode:'INVALID_CONTENT_TYPE'});
  }
  const local='aaa/local';
  const {data:{installId}}=await request('plugins/inspect?source=github','POST',await pack({...manifest,id:local}));
  expect(await request('plugins/install?source=github','POST',{installId})).toMatchObject({data:{item:{source:'local'}}});
  await app.close();
  await release('2.0.0');
  app=await start(options);
  const order=[{id:world,source:'builtin'},{id,source:'builtin'},{id:local,source:'local'}];
  const {items}=(await request('plugins')).data;
  expect(items).toMatchObject(order);
  expect(items[1]).toMatchObject({version:'2.0.0',enabled:true});
  expect((await request('agent-definitions/extensions')).data.providers).toMatchObject(order);
  expect((await request(item)).data).toMatchObject({revision:preset.revision,definition:{plugins:{}}});
  expect(await request(data+'get','POST',saved)).toMatchObject({data:{version:1,value:false}});
  await app.close();
  app=await start(options);
  expect((await request('plugins')).data.items).toMatchObject(order);
  expect(await request(data+'get','POST',saved)).toMatchObject({data:{version:1,value:false}});

  // A shipped plugin can restart its version series when it moves to an independent repository.
  await app.close();
  await release('0.0.1');
  app=await start(options);
  expect((await request('plugins')).data.items).toMatchObject([
    order[0],{id,source:'builtin',version:'0.0.1',enabled:true,error:null},order[2],
  ]);
  expect(await request(data+'get','POST',saved)).toMatchObject({data:{version:1,value:false}});
  expect((await request(item)).data).toMatchObject({revision:preset.revision,definition:{plugins:{}}});

  // Removing a shipped ID must not silently activate the old ZIP or trust a new source.
  await app.close();
  const {state,url,requests}=releases('SillyRealms/Alpha');
  state.version='0.0.1';
  await writeFile(path,JSON.stringify({...base,plugins:[]}));
  app=await start(options);
  app.ready();
  expect((await request('plugins')).data.items).toMatchObject([order[0],order[2]]);
  expect((await request('agent-definitions/extensions')).data.providers).toMatchObject([order[0],order[2]]);
  expect(requests).toEqual([]);
  const {data:preview}=await request('plugins/inspect','POST',{url});
  expect(preview).toMatchObject({operation:'install',source:'github',previous:null,retainedData:true});
  expect((await request('plugins')).data.items).toMatchObject([order[0],order[2]]);
  const github={id,source:'github',version:state.version,enabled:true,error:null,github:{repository:state.repo,commit:state.sha}};
  expect(await request('plugins/install','POST',{installId:preview.installId})).toMatchObject({data:{item:github}});
  await app.close();
  app=await start(options);
  expect((await request('plugins')).data.items).toMatchObject([order[0],github,order[2]]);
  expect(await request(data+'get','POST',saved)).toMatchObject({data:{version:1,value:false}});
  expect(await request('plugins/'+id+'/enabled','PATCH',{enabled:false})).toMatchObject({success:true});
},20000);
