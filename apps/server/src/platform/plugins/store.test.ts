import {it,expect,onTestFinished} from 'vitest';
import {createScratch} from '../../infra/files/scratch.js';
import {openDatabase} from '../../infra/sqlite/connection.js';
import {installed,schema} from './store.js';
import {createPlugins} from './index.js';
import {hasPrivateData,privateData} from './data.js';
import {join} from 'node:path';
import {mkdir,writeFile,readFile,readdir} from 'node:fs/promises';

it('writes switches and cached results independently and clears the entire origin on local replacement',async()=>{
  const dir=await createScratch(),db=openDatabase(dir);
  onTestFinished(async()=>{db.close();await dir.dispose();});
  db.exec(schema);
  const statements:string[]=[];
  const records=installed({...db,prepare(sql){
    statements.push(sql);
    return db.prepare(sql);
  }});
  const id='example/memory',github={repositoryId:'14122',repository:'Example/Memory',commit:'1'.repeat(40)};
  const update={version:'1.3.0',specVersion:'0.1',commit:'2'.repeat(40),notes:'Next',checkedAt:1000};
  expect(()=>records.put(id,'1.2.0','github',true)).toThrow('PLUGIN_ORIGIN_CONFLICT');
  expect(()=>records.put(id,'1.2.0','local',true,github)).toThrow('PLUGIN_ORIGIN_CONFLICT');
  expect(()=>records.put(id,'1.2.0','github',true,{...github,repository:'other/memory'})).toThrow('GITHUB_PLUGIN_ID_MISMATCH');
  records.put(id,'1.2.0','github',true,github);
  statements.length=0;
  records.enable(id,false);
  records.cache(id,update);
  expect(statements).toEqual(['UPDATE plugins SET enabled=? WHERE id=? AND deleted=0',
    expect.stringMatching(/^UPDATE plugins SET metadata=json_set\(metadata,'\$\.update',json\(\?\)\) WHERE /)]);
  const read=()=>db.prepare('SELECT enabled,version,source,metadata FROM plugins WHERE id=?').get(id)!;
  const previous=read();
  expect(previous).toMatchObject({enabled:0,version:'1.2.0',source:'github'});
  expect(JSON.parse(String(previous.metadata))).toEqual({...github,update});
  expect(records.list()[0]?.install.github).toEqual({...github,update});
  expect(()=>db.transaction(()=>{
    records.put(id,'1.3.0','local',false);
    throw Error('ABORT_INSTALL');
  })).toThrow('ABORT_INSTALL');
  expect(read()).toEqual(previous);
  records.put(id,'1.3.0','local',false);
  expect(read()).toEqual({version:'1.3.0',enabled:0,source:'local',metadata:'{}'});
});

it('restores the plugin and its files before unregistering if clearing private data fails',async()=>{
  const dir=await createScratch(),db=openDatabase(dir);
  db.exec(schema);
  const id='demo/rollback',version='1.2.3',addr={scope:'settings',scopeId:'',key:'keep'};
  const file=join(dir.root,'plugins',id,version);
  const source=JSON.stringify({id,name:'Demo',version,specVersion:'0.1',settings:'components/Settings.tsx'});
  let changes=0;
  const app=createPlugins(db,dir.root,{inUse:()=>false,inspect:async()=>{},prepareAttachment:()=>undefined,installPreset:()=>{}},
    {changed:()=>{changes++;}});
  onTestFinished(async()=>{await app.close();db.close();await dir.dispose();});
  await mkdir(join(file,'components'),{recursive:true});
  await writeFile(join(file,'manifest.json'),source);
  await writeFile(join(file,'components','Settings.tsx'),'export default ()=>null;');
  installed(db).put(id,version,'local',true);
  await app.start();
  const current=app.list()[0]!;
  expect(current.error).toBeNull();
  const data=app.data(id);
  await data.set({...addr,value:42});
  db.exec("CREATE TEMP TRIGGER fail_delete BEFORE DELETE ON plugin_data BEGIN SELECT RAISE(ABORT,'DENIED'); END");
  await expect(app.uninstall(id,current.installationRevision!,true)).rejects.toThrow('DENIED');
  expect(await readFile(join(file,'manifest.json'),'utf8')).toBe(source);
  expect((await readdir(join(dir.root,'plugins'))).filter(n=>n.startsWith('.install-'))).toEqual([]);
  expect(await data.get(addr)).toMatchObject({value:42});
  expect(installed(db).list()).toHaveLength(1);
  expect(app.list()).toEqual([current]);
  expect(changes).toBe(0);
  db.exec('DROP TRIGGER fail_delete');
  await app.uninstall(id,current.installationRevision!,true);
  expect(installed(db).list()).toEqual([]);
  expect(hasPrivateData(db,id)).toBe(false);
  expect(await privateData(db,id).get(addr)).toBeNull();
  expect(()=>data.get(addr)).toThrow('PLUGIN_NOT_FOUND');
  expect(changes).toBe(1);
});

it('isolates mismatched legacy GitHub metadata without executing, migrating or losing the uninstall handle',async()=>{
  const dir=await createScratch(),db=openDatabase(dir);
  db.exec(schema);
  const id='example/memory',version='1.0.0',file=join(dir.root,'plugins',id,version);
  const raw=JSON.stringify({repositoryId:'143',repository:'example/plugin-memory',commit:'1'.repeat(40),
    update:{version:'2.0.0',commit:'2'.repeat(40),specVersion:'0.1',checkedAt:1}});
  db.prepare("INSERT INTO plugins(id,version,source,metadata) VALUES(?,?,'github',?)").run(id,version,raw);
  let inspections=0;
  const app=createPlugins(db,dir.root,{inUse:()=>false,inspect:async()=>{inspections++;},prepareAttachment:()=>undefined,installPreset:()=>{}});
  onTestFinished(async()=>{await app.close();db.close();await dir.dispose();});
  await mkdir(join(file,'components'),{recursive:true});
  await writeFile(join(file,'manifest.json'),JSON.stringify({id,version,name:'Memory',specVersion:'0.1',settings:'components/Settings.tsx'}));
  await writeFile(join(file,'components','Settings.tsx'),'export default ()=>null;');
  await app.start();
  app.ready();
  const row=app.list()[0]!;
  expect(row).toMatchObject({id,source:'github',instanceId:null,error:'GITHUB_PLUGIN_ID_MISMATCH',manifest:null});
  expect(row.github).toBeUndefined();
  expect(await app.retry(id)).toEqual(row);
  expect(inspections).toBe(0);
  expect(app.update(id)).toBeNull();
  expect(db.prepare('SELECT metadata FROM plugins WHERE id=?').get(id)?.metadata).toBe(raw);
  await app.uninstall(id,row.installationRevision!,false);
  expect(app.list()).toEqual([]);
});

it('only trusts current platform registrations and never adopts an existing GitHub installation as built-in',async()=>{
  const dir=await createScratch(),db=openDatabase(dir);
  db.exec(schema);
  const records=installed(db),id='example/player',version='1.0.0',orphan='example/retired';
  records.put(orphan,version,'builtin',true);
  const host={inUse:()=>false,inspect:async()=>{},prepareAttachment:()=>undefined,installPreset:()=>{}};
  const app=createPlugins(db,dir.root,host);
  const next=createPlugins(db,dir.root,host,{packages:[{id,version,open:async()=>{throw Error('UNEXPECTED_OPEN');}}]});
  onTestFinished(async()=>{await app.close();await next.close();db.close();await dir.dispose();});
  await app.start();
  expect(app.list()).toEqual([]);
  expect(app.builtin(orphan)).toBe(false);
  await app.close();
  records.put(id,version,'github',true,{repositoryId:'42',repository:id,commit:'1'.repeat(40)});
  const previous=records.list();
  await expect(next.start()).rejects.toThrow('PLUGIN_ID_CONFLICT');
  expect(records.list()).toEqual(previous);
});

it('distinguishes uninstalled IDs from new IDs and rejects stale writes without exposing the old version',async()=>{
  const dir=await createScratch(),db=openDatabase(dir);
  onTestFinished(async()=>{db.close();await dir.dispose();});
  db.exec(schema);
  const records=installed(db),id='example/archive';
  const github={repository:id,repositoryId:'43',commit:'1'.repeat(40)};
  const update={version:'3.0.0',specVersion:'0.1',commit:'2'.repeat(40),checkedAt:1000};
  expect(records.exists(id)).toBe(false);
  records.put(id,'2.0.0','github',true,github);
  records.cache(id,update);
  records.remove(id);
  records.enable(id,true);
  records.cache(id,update);
  expect(records.exists(id)).toBe(true);
  expect(records.list()).toEqual([]);
  expect(db.prepare('SELECT enabled,deleted,version,metadata FROM plugins WHERE id=?').get(id))
    .toEqual({enabled:0,deleted:1,version:'2.0.0',metadata:JSON.stringify(github)});
  expect(()=>records.remove(id)).toThrow('PLUGIN_UNINSTALL_CONFLICT');
  records.put(id,'1.0.0','local',true);
  expect(records.list()).toEqual([{id,enabled:true,version:'1.0.0',source:'local',install:{github:undefined}}]);
  records.put('demo/world','1.0.0','builtin',true);
  expect(()=>records.remove('demo/world')).toThrow('PLUGIN_UNINSTALL_CONFLICT');
  expect(()=>db.exec("UPDATE plugins SET deleted=1 WHERE source='builtin'")).toThrow();
});
