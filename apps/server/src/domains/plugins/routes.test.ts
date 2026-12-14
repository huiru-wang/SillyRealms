import {bindTransaction} from '../../infrastructure/database/transaction.js';
import { bindSessionAccess } from '../../app/session-access.js';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { openDatabase } from '../../infrastructure/database/connection.js';
import { fixtureOfficialId, testPluginDistribution, zipPluginFiles } from '../../testing/plugin-distribution.js';
import { errorHandler } from '../../platform/http/response.js';
import { createServices } from '../../app/services.js';
import { createPluginUsecases } from './operations/index.js';
import { createPluginRoutes } from './routes.js';

let root: string, db: ReturnType<typeof openDatabase>;
const id = 'acme/weather';
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'sr-install-'));
  db = openDatabase(join(root, 'database.sqlite'));
});
afterEach(() => { db.close(); rmSync(root, {recursive:true, force:true}); });

async function start() {
  const services = createServices(db, root, undefined, testPluginDistribution());
  const service = services.plugins;
  await service.initialize();
  const routes = createPluginRoutes(service, createPluginUsecases(services, bindTransaction(db)), bindSessionAccess(services.sessions));
  routes.onError(errorHandler);
  async function upload(files: Record<string, string>, confirmation?: string, ids: string[] | null = []) {
    const body = new FormData();
    if (confirmation) {
      body.set('confirmation', confirmation);
      if (ids) body.set('selectedPresetIds', JSON.stringify(ids));
    }
    body.set('file', new Blob([await zipPluginFiles(files)]), 'weather.zip');
    return routes.request('/install', {method:'POST', body});
  }
  async function install(files: Record<string, string>, ids: string[] = []) {
    const preview = await upload(files);
    expect(preview.status).toBe(409);
    const {data, errorCode} = await preview.json();
    expect(errorCode).toBe('PLUGIN_INSTALL_CONFIRMATION');
    return upload(files, data.token, ids);
  }
  return {routes, service, presets:services.presets, upload, install};
}
const files = {
  'manifest.json': JSON.stringify({id, specVersion:4, name:'Weather', version:'1.0.0', ui:{settings:'sr-asset://components/Setting.tsx'}}),
  'config/defaults.json': '{"units":"metric"}',
  'main.js': "export default {'plugin:installed': {async handle() { throw Error('unexpected hook'); }}};",
  'components/Setting.tsx': 'export default function Setting(){return null}',
};
it('rejects the retired presetNodes declaration before publishing a plugin', async () => {
  const {upload} = await start();
  const manifest = {...JSON.parse(files['manifest.json']), presetNodes: []};
  const result = await upload({...files, 'manifest.json': JSON.stringify(manifest)});
  expect(result.status).toBe(422);
  expect((await result.json()).errorMessage).toContain('presetNodes');
  expect(db.prepare('SELECT id FROM plugins WHERE id=?').get(id)).toBeUndefined();
});

it('rejects obsolete plugin versions, declarations and setting paths before installation',async()=>{
  const {upload}=await start();
  const manifest=JSON.parse(files['manifest.json']);
  for(const patch of [{specVersion:3},{components:[]},{main:'main.js'},{ui:{stage_main:'Book'}},{ui:{setting:'Book'}},{specVersion:1},{specVersion:2},{ui:{components:['Book.tsx']}},{ui:{settings:'Book.tsx'}},
    {ui:{settings:'Book'}},{ui:{settings:'sr-asset://components/../x.tsx'}}]) {
    expect((await upload({...files,'manifest.json':JSON.stringify({...manifest,...patch})})).status).toBe(422);
    expect(db.prepare('SELECT id FROM plugins WHERE id=?').get(id)).toBeUndefined();
  }
});
it('loads a settings file by URI and exposes the same file under its declared public ID',async()=>{
  const {upload,routes,install}=await start();
  const manifest={id,specVersion:4,name:'Handbook',version:'1.0.0',ui:{components:[
    {id:'Handbook',path:'sr-asset://components/Book.tsx'}
  ],settings:'sr-asset://components/Book.tsx',stage_slots:[{id:'book',slot:'story.after',component:'Handbook'}]}};
  const source={'components/Book.tsx':'export default function Book(){return null}', 'components/Setting.tsx':files['components/Setting.tsx']};
  for(const slot of ['composer.actions','overlay']) {
    const bad={...manifest,ui:{...manifest.ui,stage_slots:[{...manifest.ui.stage_slots[0],slot}]}};
    expect((await upload({...source,'manifest.json':JSON.stringify(bad)})).status).toBe(422);
  }
  expect((await install({...source,'manifest.json':JSON.stringify(manifest)})).status).toBe(201);
  const response=await routes.request('/stage-components');
  const etag=response.headers.get('etag')!;
  expect((await routes.request('/stage-components',{headers:{'If-None-Match':etag}})).status).toBe(304);
  const catalog=(await response.json()).data.plugins;
  expect(catalog.find((entry:{packageId:string})=>entry.packageId===id)).toMatchObject({
    exports:['Handbook'],items:[{id:'Handbook'}],extensions:manifest.ui.stage_slots
  });
  expect((await (await routes.request('/'+id+'/setting')).json()).data).toMatchObject({entry:'Setting',items:[{id:'Setting',component:source['components/Book.tsx']}]});
});
it('installs from multipart, makes settings ready and treats a duplicate as a conflict', async () => {
  const {upload, routes} = await start();
  const preview = await (await upload(files)).json();
  expect(preview.data).toMatchObject({publisher:'acme', exists:false, currentVersion:null, presets:[]});
  expect(db.prepare('SELECT id FROM plugins WHERE id=?').get(id)).toBeUndefined();
  const response = await upload(files, preview.data.token);
  expect(response.status).toBe(201);
  expect((await response.json()).data.item).toMatchObject({id, enabled:true});
  expect((await routes.request('/'+id+'/setting')).status).toBe(200);
  expect((await upload(files)).status).toBe(409);
  const reopened = await start();
  expect(reopened.service.requirePlugin(id).enabled).toBe(true);
  const disabled = await reopened.routes.request('/'+id+'/enabled', {
    method:'PATCH', headers:{'content-type':'application/json'}, body:JSON.stringify({enabled:false}),
  });
  expect(disabled.status).toBe(200);
  expect((await start()).service.requirePlugin(id).enabled).toBe(false);
});
it('ignores unreferenced JavaScript without executing its handler', async () => {
  const {install} = await start();
  const handle = "async handle() { throw Error('must not run'); }";
  expect((await install({...files,'main.js':"export default {'plugin:installed': {"+handle+"}}"})).status).toBe(201);
});

it('only replaces unregistered files after confirmation and initializes the new installation', async () => {
  const {upload} = await start();
  const target = join(root, 'plugins', id);
  mkdirSync(target, {recursive:true});
  const old = join(target, 'legacy.txt');
  writeFileSync(old, 'keep');
  const prompt = await upload(files);
  expect(prompt.status).toBe(409);
  const {data, errorCode} = await prompt.json();
  expect(errorCode).toBe('PLUGIN_INSTALL_CONFIRMATION');
  expect(data).toMatchObject({id, currentVersion:null, incomingVersion:'1.0.0', exists:true});
  expect((await upload({...files, 'config/defaults.json':'{}'}, data.token)).status).toBe(409);
  expect(db.prepare('SELECT id FROM plugins WHERE id=?').get(id)).toBeUndefined();
  expect(readFileSync(old, 'utf8')).toBe('keep');

  db.exec("CREATE TRIGGER reject_init BEFORE INSERT ON plugins BEGIN SELECT RAISE(ABORT,'forced failure'); END");
  expect((await upload(files, data.token)).status).toBe(422);
  expect(readFileSync(old, 'utf8')).toBe('keep');
  expect(db.prepare('SELECT id FROM plugins WHERE id=?').get(id)).toBeUndefined();
  db.exec('DROP TRIGGER reject_init');
  const retry = await (await upload(files)).json();
  expect((await upload(files, retry.data.token)).status).toBe(201);
  expect(existsSync(old)).toBe(false);
  expect((await start()).service.requirePlugin(id).enabled).toBe(true);
});

it('restores an unregistered directory on startup after an interrupted swap', async () => {
  const {service} = await start();
  const target = join(root, 'plugins', id);
  mkdirSync(target, {recursive:true});
  writeFileSync(join(target, 'old'), 'keep');
  const stage = await service.stageInstall(await zipPluginFiles(files));
  stage.replace(null, await stage.checkTarget(), () => {});
  await start();
  expect(readFileSync(join(target, 'old'), 'utf8')).toBe('keep');
  expect(existsSync(join(target, 'manifest.json'))).toBe(false);
});

it('requires confirmation for upgrades, same-version replacements and downgrades, and preserves local state', async () => {
  const {upload, service, install} = await start();
  await install(files);
  service.enable(id, false);
  const candidate = (version:string, name:string) => ({...files,
    'manifest.json':JSON.stringify({...JSON.parse(files['manifest.json']),version,name}),
    'main.js': "export default {'plugin:installed':{async handle(){throw Error('must not rerun')}}}",
  });
  let previous = '1.0.0';
  for (const [version,name] of [['2.0.0','upgrade'],['2.0.0','same version'],['1.0.0','downgrade']] as const) {
    const next = candidate(version,name);
    const before = await upload(next);
    expect(before.status).toBe(409);
    const {data, errorCode} = await before.json();
    expect(errorCode).toBe('PLUGIN_INSTALL_CONFIRMATION');
    expect(data).toMatchObject({id, currentVersion:previous, incomingVersion:version});
    expect(service.requirePlugin(id).manifest.version).toBe(previous);
    expect((await upload(candidate(version,'different bytes'),data.token)).status).toBe(409);
    const applied = await upload(next,data.token);
    expect(applied.status).toBe(200);
    expect((await applied.json()).data.item).toMatchObject({id,version,name,enabled:false});
    expect(service.list().filter(item=>item.id===id)).toHaveLength(1);
    expect((await upload(next,data.token)).status).toBe(409);
    previous = version;
  }
  const reopened = await start();
  expect(reopened.service.requirePlugin(id).manifest.name).toBe('downgrade');
  expect(reopened.service.requirePlugin(id).enabled).toBe(false);
});

it('restores the old package if replacement cannot commit', async () => {
  const {upload, service, install} = await start();
  await install(files);
  const next = {...files,'manifest.json':JSON.stringify({...JSON.parse(files['manifest.json']),version:'1.1.0'})};
  const {data:{token}} = await (await upload(next)).json();
  db.exec("CREATE TRIGGER reject_replacement BEFORE UPDATE OF version ON plugins BEGIN SELECT RAISE(ABORT,'forced failure'); END");
  expect((await upload(next,token)).status).toBe(422);
  expect(service.requirePlugin(id).manifest.version).toBe('1.0.0');
  expect(JSON.parse(readFileSync(join(root,'plugins',id,'manifest.json'),'utf8')).version).toBe('1.0.0');
  db.exec('DROP TRIGGER reject_replacement');
  expect((await upload(next,token)).status).toBe(200);
});

it.each([false, true])('recovers an interrupted directory replacement using the committed installation revision (%s)', async committed => {
  const {service, install} = await start();
  await install(files);
  const next = {...files,'manifest.json':JSON.stringify({...JSON.parse(files['manifest.json']),version:'2.0.0'})};
  const stage = await service.stageInstall(await zipPluginFiles(next));
  const revision = db.prepare("SELECT json_extract(settings_json,'$.installRevision') AS revision FROM plugins WHERE id=?").get(id)!.revision as string;
  stage.replace(revision, await stage.checkTarget(), () => {
    if (committed) db.prepare("UPDATE plugins SET version='2.0.0',settings_json=json_set(settings_json,'$.installRevision','next') WHERE id=?").run(id);
  });
  // Simulate exit after the directory swap, before normal staging cleanup.
  const reopened = await start();
  expect(reopened.service.requirePlugin(id).manifest.version).toBe(committed ? '2.0.0' : '1.0.0');
});

it('repairs a registered package with no writable copy by confirming the installed version', async () => {
  const {install} = await start();
  await install(files);
  rmSync(join(root,'plugins',id),{recursive:true});
  const reopened = await start();
  const prompt = await reopened.upload(files);
  expect(prompt.status).toBe(409);
  const {data} = await prompt.json();
  expect(data.currentVersion).toBe('1.0.0');
  expect((await reopened.upload(files,data.token)).status).toBe(200);
  expect(reopened.service.requirePlugin(id).official).toBe(false);
});

it('rejects invalid package contents before registration and protects the shipped ID', async () => {
  const {upload} = await start();
  expect((await upload({...files,'manifest.json':JSON.stringify({id,specVersion:4,name:'Obsolete',version:'1.0.0',main:'main.js'})})).status).toBe(422);
  expect((await upload({...files,'CONFIG/other.json':'{}'})).status).toBe(422);
  expect(db.prepare('SELECT id FROM plugins WHERE id=?').get(id)).toBeUndefined();
  expect(existsSync(join(root,'plugins',id))).toBe(false);
  const manifest = JSON.parse(files['manifest.json']);
  expect((await upload({...files,'manifest.json':JSON.stringify({...manifest,id:fixtureOfficialId})})).status).toBe(409);
});

it('admits one concurrent upload and installs packages without server hooks', async () => {
  const {upload, service, install} = await start();
  const {data} = await (await upload(files)).json();
  const statuses = (await Promise.all([upload(files, data.token), upload(files, data.token)])).map(result => result.status);
  expect(statuses.sort()).toEqual([201,409]);
  const ui = {
    'manifest.json': JSON.stringify({id:'acme/panel', specVersion:4, version:'1.0.0', name:'Panel', ui:{settings:'sr-asset://components/Panel.tsx'}}),
    'components/Panel.tsx':'export default function Panel(){return null}',
  };
  expect((await install(ui)).status).toBe(201);
  expect(service.requirePlugin('acme/panel')).not.toHaveProperty('hooks');
});

it('isolates plugin groups, keeps exact row IDs through pagination, and arbitrates conditional writes', async () => {
  const {install, routes, service} = await start();
  expect((await install(files)).status).toBe(201);
  service.enable(id, false);
  const addr = {scope:'arbitrary', scopeId:'', key:'template'};
  const send = (op: string, body: object, owner = id, query = '') => routes.request('/'+owner+'/data/'+op+query, {
    method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body),
  });
  const result = async (op: string, body: object, owner = id) => {
    const response = await send(op, body, owner);
    expect(response.status).toBe(200);
    return (await response.json()).data;
  };
  expect(await result('get',addr)).toEqual({item:null});
  const firstWrites = await Promise.all([result('set',{...addr,value:null,sort:-2}), result('set',{...addr,value:null})]);
  const initial = firstWrites.map(r=>r.item).sort((a,b)=>a.version-b.version);
  expect(initial[1]).toMatchObject({...addr,value:null,id:initial[0].id,createdAt:initial[0].createdAt,sort:-2,version:2});
  const ifMatch = {id:initial[1].id, version:2};
  const attempts = await Promise.all([1,2].map(value=>send('set',{...addr,value,ifMatch})));
  expect(attempts.map(r=>r.status).sort()).toEqual([200,409]);
  expect(await (await attempts.find(r=>r.status===409)!).json()).toMatchObject({errorCode:'PLUGIN_DATA_CONFLICT'});
  expect((await send('delete',{...addr,ifMatch})).status).toBe(409);
  await result('set',{...addr,value:'other'},fixtureOfficialId);
  await result('set',{...addr,scopeId:'other',value:true});
  expect((await result('get',addr,fixtureOfficialId)).item.value).toBe('other');
  expect((await result('get',{...addr,scopeId:'other'})).item.value).toBe(true);
  db.exec("UPDATE sqlite_sequence SET seq=9007199254740992 WHERE name='plugin_data'");
  await result('delete',addr);
  await result('delete',addr);
  const replacement = (await result('set',{...addr,value:JSON.parse('{"__proto__":1}')})).item;
  expect(replacement.id).toBe('9007199254740993');
  expect(replacement.value).toEqual(JSON.parse('{"__proto__":1}'));
  const stale = {id:initial[0].id,version:1};
  for (const op of ['set','delete']) {
    expect((await send(op,{...addr,ifMatch:stale,...(op==='set'?{value:'old'}:{})})).status).toBe(409);
  }
  const next = (await result('set',{...addr,key:'b',value:[0,false]})).item;
  const page = await result('list',{scope:addr.scope,scopeId:'',limit:1});
  expect(page.items).toEqual([replacement]);
  const group = {scope:addr.scope,scopeId:'',cursor:page.nextCursor};
  expect(await result('list',group)).toEqual({items:[next],nextCursor:null});
  expect((await send('list',{...group,scopeId:'other'})).status).toBe(400);
  expect((await send('list',group,fixtureOfficialId)).status).toBe(400);
  for (const input of [{...addr,scope:''},{...addr,key:'x'.repeat(257)},{...addr,pluginId:fixtureOfficialId}])
    expect((await send('get',input)).status).toBe(400);
  for (const input of [addr,{...addr,value:2,sort:1.1},{...addr,value:null,ifMatch:{id:'bad',version:1}}])
    expect((await send('set',input)).status).toBe(400);
  expect((await send('list',{...group,cursor:'?' })).status).toBe(400);
  expect((await send('get',addr,'absent/plugin')).status).toBe(404);
  expect((await send('get',addr,id,'?sessionId=missing')).status).toBe(404);
  await result('delete',{...addr,ifMatch:{id:replacement.id,version:1}});
});

it('reopens plugin data after a complete database and service restart', async () => {
  const first = await start();
  await first.install(files);
  const addr = {scope:'my group', scopeId:'', key:'setting'};
  const {item} = first.service.setData(id,{...addr,value:{enabled:false}});
  db.close();
  db = openDatabase(join(root,'database.sqlite'));
  const restarted = await start();
  const result = await restarted.routes.request('/'+id+'/data/get',{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(addr),
  });
  expect(result.status).toBe(200);
  expect((await result.json()).data.item).toEqual(item);
});

const rule = {id:'forecast', roles:['assistant'], pattern:'sunny', replacement:{type:'markdown',text:'**sunny**'}};
function presetPackage(document: object, version = '1.0.0') {
  return {
    'manifest.json': JSON.stringify({id, specVersion:4, name:'Weather', version, ui:{message_rules:[rule]},
      presets:['a','b'].map(id => ({id, path:'presets/'+id+'.json'}))}),
    'presets/a.json': JSON.stringify({...document, name:'Forecast', description:version}),
    'presets/b.json': JSON.stringify({...document, name:'Forecast', description:version}),
  };
}

it('previews the whole package and only overwrites checked IDs in place', async () => {
  const {presets,upload,routes}=await start();
  const first=presetPackage(presets.getDefault());
  const {data}=await (await upload(first)).json();
  expect(data.presets).toEqual([{id:'a',exists:false},{id:'b',exists:false}]);
  for (const selection of [null, ['other'], ['a','a']]) {
    expect((await upload(first,data.token,selection)).status).toBe(400);
  }
  expect(presets.get('a')).toBeNull();
  expect(existsSync(join(root,'plugins','acme'))).toBe(false);
  expect(existsSync(join(root,'plugins',id))).toBe(false);
  expect((await upload(first,data.token,['a','b'])).status).toBe(201);
  const a=presets.require('a'), b=presets.require('b');
  expect(a).toMatchObject({name:'Forecast',source:id,revision:1});
  expect(b).toMatchObject({name:'Forecast(1)',source:id,revision:1});
  const catalog=(await (await routes.request('/stage-components')).json()).data.plugins;
  expect(catalog.find((p:{packageId:string})=>p.packageId===id)).toMatchObject({rules:[rule],items:[]});
  db.exec(`INSERT INTO worlds(id,spec_version,publication_json,name,characters_json,openings_json,state,default_preset_id,created_at,updated_at)
    VALUES('w','0.8','{}','World','[]','[]','{}','a',1,1);
    INSERT INTO sessions(id,world_id,runtime_config,user_character_id,state,created_at,updated_at)
    VALUES('s','w','{"narrative_preset_id":"a"}','player','{}',1,1);`);
  const next=presetPackage(presets.getDefault(),'2.0.0');
  const {data:preview}=await (await upload(next)).json();
  expect(preview.presets).toEqual([{id:'a',exists:true},{id:'b',exists:true}]);
  expect((await upload(next,preview.token,['a'])).status).toBe(200);
  expect((await upload(next,preview.token,['a'])).status).toBe(409);
  expect(presets.require('a')).toMatchObject({createdAt:a.createdAt,revision:2,description:'2.0.0',source:id});
  expect(presets.require('b')).toEqual(b);
  expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  expect(db.prepare('SELECT default_preset_id,narrative_preset_ref FROM worlds JOIN sessions ON world_id=worlds.id').get())
    .toMatchObject({default_preset_id:'a',narrative_preset_ref:'a'});
});

it('refreshes confirmation on a new ID collision and never imports unselected presets on restart',async()=>{
  const {presets,upload}=await start();
  const pkg=presetPackage(presets.getDefault());
  const {data}=await (await upload(pkg)).json();
  presets.importFromPlugin('a','other/plugin',presets.getDefault());
  const original=presets.require('a');
  const stale=await upload(pkg,data.token,['a']);
  expect(stale.status).toBe(409);
  const {data:updated}=await stale.json();
  expect(updated.presets[0]).toEqual({id:'a',exists:true});
  expect((await upload(pkg,updated.token,[])).status).toBe(201);
  const reopened=await start();
  expect(reopened.presets.get('a')).toEqual(original);
  expect(reopened.presets.get('b')).toBeNull();
});

it('rolls back the plugin directory and both preset writes when the second write fails',async()=>{
  const {presets,install,service}=await start();
  const original=presetPackage(presets.getDefault());
  expect((await install(original,['a','b'])).status).toBe(201);
  const snapshot=[presets.require('a'),presets.require('b')];
  db.exec("CREATE TRIGGER reject_second BEFORE UPDATE ON presets WHEN NEW.id='b' BEGIN SELECT RAISE(ABORT,'forced'); END");
  expect((await install(presetPackage(presets.getDefault(),'2.0.0'),['a','b'])).status).toBe(422);
  expect([presets.require('a'),presets.require('b')]).toEqual(snapshot);
  expect(readFileSync(join(root,'plugins',id,'manifest.json'),'utf8')).toBe(original['manifest.json']);
  expect(service.requirePlugin(id).manifest.version).toBe('1.0.0');
});

it('rejects invalid preset files, duplicate IDs and illegal rule declarations before confirmation',async()=>{
  const {presets,upload}=await start();
  const pkg=presetPackage(presets.getDefault());
  const manifest=JSON.parse(pkg['manifest.json']);
  expect((await upload({...pkg,'presets/b.json':'{}'})).status).toBe(422);
  for(const patch of [{presets:[manifest.presets[0],manifest.presets[0]]},
    ...[[rule,rule],[{...rule,scope:'message'}],[{...rule,pattern:'('}],
      [{...rule,replacement:{type:'component',component:'Missing'}}]].map(message_rules=>({ui:{message_rules}}))]) {
    expect((await upload({...pkg,'manifest.json':JSON.stringify({...manifest,...patch})})).status).toBe(422);
  }
});
