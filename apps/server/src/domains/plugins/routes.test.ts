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
import { bindTransaction } from '../../infrastructure/database/transaction.js';
import { narrativePreset, worldPublication } from '../../testing/fixtures.js';
import { createPluginRoutes } from './routes.js';

let root: string, db: ReturnType<typeof openDatabase>;
const id = 'acme/weather';
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'sr-install-'));
  db = openDatabase(join(root, 'database.sqlite'));
});
afterEach(() => { db.close(); rmSync(root, {recursive:true, force:true}); });

async function start(canAccessSession?: (id: string) => boolean) {
  const services = createServices(db, root, undefined, testPluginDistribution());
  const service = services.plugins;
  await service.initialize();
  const routes = createPluginRoutes(service, createPluginUsecases(services, bindTransaction(db)), { requireSession: bindSessionAccess(services.sessions, canAccessSession) });
  routes.onError(errorHandler);
  async function upload(files: Record<string, string>, confirmation?: string) {
    const body = new FormData();
    if (confirmation) body.set('confirmation', confirmation);
    body.set('file', new Blob([await zipPluginFiles(files)]), 'weather.zip');
    return routes.request('/install', {method:'POST', body});
  }
  return {routes, services, service, upload};
}
const files = {
  'manifest.json': JSON.stringify({id, specVersion:3, name:'Weather', version:'1.0.0', main:'main.js', ui:{setting:'sr-asset://components/Setting.tsx'}}),
  'config/defaults.json': '{"units":"metric"}',
  'main.js': `import defaults from './config/defaults.json';
    export default {'plugin:installed': {async handle(api) { await api.kv.set('units', defaults.units); }}};`,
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
  for(const patch of [{specVersion:1},{specVersion:2},{ui:{components:['Book.tsx']}},{ui:{setting:'Book.tsx'}},
    {ui:{setting:'Book'}},{ui:{setting:'sr-asset://components/../x.tsx'}}]) {
    expect((await upload({...files,'manifest.json':JSON.stringify({...manifest,...patch})})).status).toBe(422);
    expect(db.prepare('SELECT id FROM plugins WHERE id=?').get(id)).toBeUndefined();
  }
});
it('loads a settings file by URI and exposes the same file under its declared public ID',async()=>{
  const {upload,routes}=await start();
  const manifest={id,specVersion:3,name:'Handbook',version:'1.0.0',components:[
    {id:'Handbook',path:'sr-asset://components/Book.tsx'}
  ],ui:{setting:'sr-asset://components/Book.tsx',stage_extensions:[{id:'book',slot:'story.after',component:'Handbook'}]}};
  const source={'components/Book.tsx':'export default function Book(){return null}', 'components/Setting.tsx':files['components/Setting.tsx']};
  for(const slot of ['composer.actions','overlay']) {
    const bad={...manifest,ui:{...manifest.ui,stage_extensions:[{...manifest.ui.stage_extensions[0],slot}]}};
    expect((await upload({...source,'manifest.json':JSON.stringify(bad)})).status).toBe(422);
  }
  expect((await upload({...source,'manifest.json':JSON.stringify(manifest)})).status).toBe(201);
  const response=await routes.request('/stage-components');
  const etag=response.headers.get('etag')!;
  expect((await routes.request('/stage-components',{headers:{'If-None-Match':etag}})).status).toBe(304);
  const catalog=(await response.json()).data.plugins;
  expect(catalog.find((entry:{packageId:string})=>entry.packageId===id)).toMatchObject({
    exports:['Handbook'],items:[{id:'Handbook'}],extensions:manifest.ui.stage_extensions
  });
  expect((await (await routes.request('/'+id+'/setting')).json()).data).toMatchObject({entry:'Setting',items:[{id:'Setting',component:source['components/Book.tsx']}]});
});
it('imports the archived action plugin independently and caps matched output at four suggestions', async () => {
  const services = createServices(db, root, undefined, testPluginDistribution());
  const plugins = services.plugins;
  await plugins.initialize();
  const routes = createPluginRoutes(plugins, createPluginUsecases(services, bindTransaction(db)), { requireSession: bindSessionAccess(services.sessions) });
  const body = new FormData();
  const archive = readFileSync(new URL('../../../../../data/initial/plugins/action-suggestions-2.0.0.zip', import.meta.url));
  body.set('file', new Blob([new Uint8Array(archive)]), 'action-suggestions-2.0.0.zip');
  const response = await routes.request('/install', {method:'POST', body});
  expect(response.status).toBe(201);
  const {data: {item}} = await response.json();
  expect(item).toMatchObject({id:'sillyrealms/action-suggestions',version:'2.0.0',official:false,enabled:true});
  expect(item).not.toHaveProperty('presetNodes');
  const again = await routes.request('/install', {method:'POST', body});
  expect(again.status).toBe(409);
  const {data: prompt} = await again.json();
  expect(prompt).toMatchObject({id:item.id,currentVersion:'2.0.0',incomingVersion:'2.0.0'});
  body.set('confirmation', prompt.token);
  expect((await routes.request('/install', {method:'POST', body})).status).toBe(200);
  expect(plugins.getValue(item.id,'maxItems')).toBe(3);
  plugins.setValue(item.id, 'maxItems', 5);
  db.prepare("INSERT INTO runs(id,session_id,assistant_entry_id,status,created_at,finished_at) VALUES('r','s','a','completed',1,2)").run();
  const execution = plugins.freeze({kind:'narrative',sessionId:'s',latestRunId:'r',executionId:'a',mode:'model',input:null},
    new AbortController().signal, () => {});
  const payload = JSON.stringify(['一','二','三','四','五']);
  execution.notifyOutput('<sr_ext_actions>' + payload + '</sr_ext_actions>');
  execution.release();
  await plugins.drainOutput();
  expect(plugins.runRecord(item.id,'s','r')?.data).toEqual({items:['一','二','三','四']});

});

it('binds deferred writes to the originating execution even after the session advances or regenerates', async () => {
  const {upload,service} = await start();
  await upload({...files,'main.js':`export default {'output.afterGenerate':{async handle(output,e,api){
    await api.runData.save({text:output.text,attempt:e.executionId,run:e.latestRunId});
  }}}`});
  const insert = db.prepare("INSERT INTO runs(id,session_id,assistant_entry_id,status,created_at,finished_at) VALUES(?,'s',?,'completed',1,2)");
  insert.run('r','a');
  const notify = (executionId:string,text:string) => {
    const attempt = service.freeze({kind:'narrative',sessionId:'s',latestRunId:'r',executionId,mode:'model',input:null},
      new AbortController().signal,()=>{});
    attempt.release();
    attempt.notifyOutput(text);
  };
  notify('a','first');
  insert.run('next','b');
  await service.drainOutput();
  expect(service.runRecord(id,'s','r')?.data).toEqual({text:'first',attempt:'a',run:'r'});
  notify('a','late');
  db.prepare("UPDATE runs SET assistant_entry_id='new' WHERE id='r'").run();
  service.reset('s','r');
  await service.drainOutput();
  expect(service.runRecord(id,'s','r')).toBeNull();
  notify('new','replacement');
  await service.drainOutput();
  expect(service.runRecord(id,'s','r')?.data).toEqual({text:'replacement',attempt:'new',run:'r'});
});

it('isolates failing output listeners and audits long raw text without storing it', async () => {
  const {upload,service} = await start();
  for (const [name, body] of [
    ['acme/fails', "throw Error('failed')"],
    ['acme/reads', 'await api.runData.save(output.text.length)'],
  ] as const) {
    const manifest = {...JSON.parse(files['manifest.json']),id:name};
    expect((await upload({...files,'manifest.json':JSON.stringify(manifest),
      'main.js':"export default {'output.afterGenerate':{async handle(output,e,api){"+body+"}}}"})).status).toBe(201);
    service.configureAudit(name,true);
  }
  db.prepare("INSERT INTO runs(id,session_id,assistant_entry_id,status,created_at,finished_at) VALUES('r','s','a','completed',1,2)").run();
  const run = service.freeze({kind:'narrative',sessionId:'s',latestRunId:'r',executionId:'a',mode:'model',input:null},
    new AbortController().signal,()=>{});
  const raw = 'private-output'.repeat(80000);
  run.release();
  run.notifyOutput(raw);
  await service.drainOutput();
  await new Promise<void>(resolve=>setImmediate(resolve));
  expect(service.runRecord('acme/reads','s','r')?.data).toBe(raw.length);
  const rows = db.prepare('SELECT hook_result,summary_json FROM plugin_hook_audit ORDER BY plugin_id').all();
  expect(rows.map(row=>row.hook_result)).toEqual(['failed','accepted']);
  expect(JSON.stringify(rows)).not.toContain('private-output');
});

it.each([["['plugin']",false],["['narrative','plugin']",true]])(
  'filters output delivery by sources %s', async (sources, delivered) => {
    const {upload,service} = await start();
    await upload({...files,'main.js':"export default {'output.afterGenerate':{sources:"+sources+
      ",async handle(o,e,api){await api.runData.save(null)}}}"});
    db.prepare("INSERT INTO runs(id,session_id,assistant_entry_id,status,created_at,finished_at) VALUES('r','s','a','completed',1,2)").run();
    const run = service.freeze({kind:'narrative',sessionId:'s',latestRunId:'r',executionId:'a',mode:'model',input:null},
      new AbortController().signal,()=>{});
    run.notifyOutput('正文');
    run.release();
    await service.drainOutput();
    expect(service.runRecord(id,'s','r')).toEqual(delivered ? {runId:'r',dataVersion:1,data:null} : null);
  });

it('installs from multipart, makes settings ready and treats a duplicate as a conflict', async () => {
  const {upload, routes} = await start();
  const response = await upload(files);
  expect(response.status).toBe(201);
  expect((await response.json()).data.item).toMatchObject({id, enabled:true, hooks:['plugin:installed']});
  expect((await (await routes.request('/'+id+'/kv?key=units')).json()).data.value).toBe('metric');
  expect((await routes.request('/'+id+'/setting')).status).toBe(200);
  expect((await upload(files)).status).toBe(409);
  const reopened = await start();
  expect(reopened.service.requirePlugin(id).enabled).toBe(true);
  const disabled = await reopened.routes.request('/'+id+'/enabled', {
    method:'PATCH', headers:{'content-type':'application/json'}, body:JSON.stringify({enabled:false}),
  });
  expect(disabled.status).toBe(200);
  expect((await start()).service.requirePlugin(id).enabled).toBe(false);
  expect(db.prepare('SELECT revision FROM plugin_kv WHERE plugin_id=? AND key=?').get(id,'units')?.revision).toBe(1);
});
it.each(['handle() {}','async handle() { return 1; }',"async handle(api) { await api.kv.set('bad',1); throw Error('failed'); }"])(
  'keeps a failed installation unpublished until explicit reimport: %s', async handle => {
    const {upload} = await start();
    expect((await upload({...files,'main.js':"export default {'plugin:installed': {"+handle+"}}"})).status).toBe(422);
    const reopened = await start();
    expect((await reopened.routes.request('/'+id+'/setting')).status).toBe(404);
    expect(reopened.service.getValue(id,'bad')).toBeUndefined();
    const prompt = await reopened.upload(files);
    expect(prompt.status).toBe(409);
    const {data} = await prompt.json();
    expect(data.pending).toBe(true);
    expect((await reopened.upload(files,data.token)).status).toBe(200);
    expect(reopened.service.getValue(id,'units')).toBe('metric');
  },
);
it('only replaces unregistered files after confirmation and initializes the new installation', async () => {
  const {upload, service} = await start();
  const target = join(root, 'plugins', id);
  mkdirSync(target, {recursive:true});
  const old = join(target, 'legacy.txt');
  writeFileSync(old, 'keep');
  const prompt = await upload(files);
  expect(prompt.status).toBe(409);
  const {data, errorCode} = await prompt.json();
  expect(errorCode).toBe('PLUGIN_OVERWRITE_CONFIRMATION');
  expect(data).toMatchObject({id, currentVersion:null, incomingVersion:'1.0.0', pending:false});
  expect((await upload({...files, 'config/defaults.json':'{}'}, data.token)).status).toBe(409);
  expect(db.prepare('SELECT id FROM plugins WHERE id=?').get(id)).toBeUndefined();
  expect(readFileSync(old, 'utf8')).toBe('keep');

  const broken = {...files, 'main.js':"export default {'plugin:installed':{async handle(){throw Error('failed')}}}"};
  const brokenPrompt = await (await upload(broken)).json();
  expect((await upload(broken, brokenPrompt.data.token)).status).toBe(422);
  expect(readFileSync(old, 'utf8')).toBe('keep');

  db.exec("CREATE TRIGGER reject_init BEFORE INSERT ON plugin_kv BEGIN SELECT RAISE(ABORT,'forced failure'); END");
  expect((await upload(files, data.token)).status).toBe(422);
  expect(readFileSync(old, 'utf8')).toBe('keep');
  expect(db.prepare('SELECT id FROM plugins WHERE id=?').get(id)).toBeUndefined();
  db.exec('DROP TRIGGER reject_init');
  const retry = await (await upload(files)).json();
  expect((await upload(files, retry.data.token)).status).toBe(201);
  expect(existsSync(old)).toBe(false);
  expect(service.getValue(id, 'units')).toBe('metric');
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
  const {upload, service} = await start();
  await upload(files);
  service.enable(id, false);
  service.configureAudit(id, true);
  service.setValue(id, 'units', 'custom');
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
    expect(errorCode).toBe('PLUGIN_OVERWRITE_CONFIRMATION');
    expect(data).toMatchObject({id, currentVersion:previous, incomingVersion:version});
    expect(service.requirePlugin(id).manifest.version).toBe(previous);
    expect((await upload(candidate(version,'different bytes'),data.token)).status).toBe(409);
    const applied = await upload(next,data.token);
    expect(applied.status).toBe(200);
    expect((await applied.json()).data.item).toMatchObject({id,version,name,enabled:false,hookAuditEnabled:true});
    expect(service.getValue(id,'units')).toBe('custom');
    expect(service.list().filter(item=>item.id===id)).toHaveLength(1);
    expect((await upload(next,data.token)).status).toBe(409);
    previous = version;
  }
  const reopened = await start();
  expect(reopened.service.requirePlugin(id).manifest.name).toBe('downgrade');
  expect(reopened.service.requirePlugin(id).enabled).toBe(false);
});

it('waits for a frozen Run and restores the old package if replacement cannot commit', async () => {
  const {upload, service} = await start();
  await upload(files);
  const next = {...files,'manifest.json':JSON.stringify({...JSON.parse(files['manifest.json']),version:'1.1.0'})};
  const {data:{token}} = await (await upload(next)).json();
  const run = service.freeze({kind:'narrative',sessionId:'s',latestRunId:'r',executionId:'a',mode:'model',input:null},new AbortController().signal,()=>{});
  expect((await (await upload(next,token)).json()).errorCode).toBe('PLUGIN_IN_USE');
  run.release();
  db.exec("CREATE TRIGGER reject_replacement BEFORE UPDATE OF version ON plugins BEGIN SELECT RAISE(ABORT,'forced failure'); END");
  expect((await upload(next,token)).status).toBe(422);
  expect(service.requirePlugin(id).manifest.version).toBe('1.0.0');
  expect(JSON.parse(readFileSync(join(root,'plugins',id,'manifest.json'),'utf8')).version).toBe('1.0.0');
  db.exec('DROP TRIGGER reject_replacement');
  expect((await upload(next,token)).status).toBe(200);
});

it.each([false, true])('recovers an interrupted directory replacement using the committed installation revision (%s)', async committed => {
  const {upload, service} = await start();
  await upload(files);
  const next = {...files,'manifest.json':JSON.stringify({...JSON.parse(files['manifest.json']),version:'2.0.0'})};
  const stage = await service.stageInstall(await zipPluginFiles(next));
  stage.replace('', await stage.checkTarget(), () => {
    if (committed) db.prepare("UPDATE plugins SET version='2.0.0',settings_json=json_set(settings_json,'$.installRevision','next') WHERE id=?").run(id);
  });
  // Simulate exit after the directory swap, before normal staging cleanup.
  const reopened = await start();
  expect(reopened.service.requirePlugin(id).manifest.version).toBe(committed ? '2.0.0' : '1.0.0');
  expect(reopened.service.getValue(id,'units')).toBe('metric');
});

it('repairs a registered package with no writable copy by confirming the installed version', async () => {
  const {upload, service} = await start();
  await upload(files);
  service.setValue(id,'units','saved');
  rmSync(join(root,'plugins',id),{recursive:true});
  const reopened = await start();
  const prompt = await reopened.upload(files);
  expect(prompt.status).toBe(409);
  const {data} = await prompt.json();
  expect(data.currentVersion).toBe('1.0.0');
  expect((await reopened.upload(files,data.token)).status).toBe(200);
  expect(reopened.service.getValue(id,'units')).toBe('saved');
  expect(reopened.service.requirePlugin(id).official).toBe(false);
});

it('rejects invalid package contents before registration and protects the shipped ID', async () => {
  const {upload} = await start();
  expect((await upload({...files,'config/defaults.json':'broken'})).status).toBe(422);
  expect((await upload({...files,'CONFIG/other.json':'{}'})).status).toBe(422);
  expect(db.prepare('SELECT id FROM plugins WHERE id=?').get(id)).toBeUndefined();
  expect(existsSync(join(root,'plugins',id))).toBe(false);
  const manifest = JSON.parse(files['manifest.json']);
  expect((await upload({...files,'manifest.json':JSON.stringify({...manifest,id:fixtureOfficialId})})).status).toBe(409);
});

it('admits one concurrent upload and installs packages without server hooks', async () => {
  const {upload, service} = await start();
  const statuses = (await Promise.all([upload(files), upload(files)])).map(result => result.status);
  expect(statuses.sort()).toEqual([201,409]);
  expect(db.prepare("SELECT revision FROM plugin_kv WHERE plugin_id=? AND key='units'").get(id)?.revision).toBe(1);
  const ui = {
    'manifest.json': JSON.stringify({id:'acme/panel', specVersion:3, version:'1.0.0', name:'Panel', ui:{setting:'sr-asset://components/Panel.tsx'}}),
    'components/Panel.tsx':'export default function Panel(){return null}',
  };
  expect((await upload(ui)).status).toBe(201);
  expect(service.requirePlugin('acme/panel').hooks).toEqual([]);
});

it('reads an enabled component plugin’s Run data across worlds and enforces session and Run scope', async () => {
  const { routes, services, service, upload } = await start(session => session !== 'denied');
  const official = fixtureOfficialId;
  const manifest = {id, specVersion:3, name:'Weather', version:'1.0.0', components:[{id:'Weather',path:'sr-asset://components/Weather.tsx'}]};
  expect((await upload({'manifest.json':JSON.stringify(manifest),
    'components/Weather.tsx':'export default function Weather(){return null}'})).status).toBe(201);
  services.models.create({ id:'model', name:'Model', providerId:'test', modelId:'test', credentialRef:'api-model-config:model' });
  services.presets.create({...narrativePreset(), id:'preset'});
  for (const worldId of ['uses-plugin', 'standalone']) {
    services.worlds.create({id:worldId, name:worldId, specVersion:'0.7', publication:worldPublication(),
      characters:[{id:'player',name:'Player',user_selectable:true}],
      openings:[{id:'start', name:'Start', content:'Opening'}]});
  }
  for (const sessionId of ['allowed', 'denied', 'other']) {
    services.sessions.create({id:sessionId,worldId:sessionId === 'other' ? 'standalone' : 'uses-plugin',
      userCharacterId:'player',runtimeConfig:{narrativePresetId:'preset',apiModelConfigId:'model'}});
    services.sessions.createOpening(sessionId, sessionId+'-run', {id:sessionId+'-entry',parentId:null,timestamp:1,
      payload:{message:{role:'assistant',content:'Opening',timestamp:1}}});
  }
  const query = (pluginId: string, sessionId: string, runId = sessionId+'-run') => routes.request('/'+pluginId+'/run-data/query',
    {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({sessionId,runId})});
  service.setValue(id, 'view/one', null);
  service.setValue(id, 'view/two', false);
  service.setValue(official, 'view/other', true);
  const path = '/' + id + '/kv?pattern=view%2F*&sessionId=';
  expect((await (await routes.request(path + 'allowed')).json()).data).toEqual({
    items:[{key:'view/one',value:null},{key:'view/two',value:false}], nextCursor:null});
  expect((await routes.request(path + 'denied')).status).toBe(404);
  service.enable(id,false);
  expect((await query(id,'allowed')).status).toBe(409);
  const write = await routes.request('/'+id+'/kv?sessionId=allowed',{method:'PUT',
    headers:{'content-type':'application/json'},body:JSON.stringify({key:'view/one',value:'denied'})});
  expect(write.status).toBe(409);
  expect(service.getValue(id,'view/one')).toBeNull();
  service.enable(id,true);
  expect((await (await query(id,'allowed')).json()).data).toBeNull();
  expect((await query(id,'other')).status).toBe(200);
  expect((await query(id,'denied')).status).toBe(404);
  expect((await query(id,'allowed','denied-run')).status).toBe(404);
  const insert = db.prepare("INSERT INTO plugin_run_data(session_id,run_id,plugin_id,data_version,data_json,created_at) VALUES('allowed','allowed-run',?,?,?,1)");
  insert.run(id, 2, 'null');
  insert.run(official, 1, '{"items":["继续"]}');
  expect((await (await query(id,'allowed')).json()).data).toEqual({runId:'allowed-run',dataVersion:2,data:null});
  expect((await (await query(official,'allowed')).json()).data).toEqual({
    runId:'allowed-run',dataVersion:1,data:{items:['继续']},
  });
});
