import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { check } from './check.mjs';
import { modules } from './modules.mjs';

const rules = [...modules.filter(m=>m.name!=='contracts'), ...['threads','agent','world','sessions','frame','host','provider',
  'page','admin','session-route','session-runtime','plugin','ui','packages/contracts/src'].map(path=>({
    path, name:path, imports: ({
      threads:{agent:['type:history']},provider:{world:['read']},
      frame:{'packages/contracts/src':['public']},
    })[path]??{},
  }))];
function fixture(t,files) {
  const temp = realpathSync(mkdtempSync(join(tmpdir(),'graph-')));
  t.after(()=>rmSync(temp,{recursive:true}));
  const root=join(temp,'new');
  const write=(path,content='')=>{
    const full=join(root,path);
    mkdirSync(dirname(full),{recursive:true});
    writeFileSync(full,typeof content==='string'?content:JSON.stringify(content));
  };
  for(const [key,value] of Object.entries(files)) write(key,value);
  return {root,write,run:()=>check(root,rules)};
}
function rejects(errors,from,reason,target,line=2) {
  assert.ok(errors.some(e=>e.from===from && e.line===line && e.reason===reason && e.target===target),JSON.stringify(errors));
}

test('desktop uses the public native contract and host without private or testing entry points',t=>{
  const script='apps/desktop/src/entry.mjs';
  const {root,write}=fixture(t,{
    'package.json':{type:'module',devDependencies:{contracts:'workspace:*',server:'workspace:*'}},
    'apps/desktop/package.json':{type:'module',dependencies:{contracts:'workspace:*',server:'workspace:*'}},
    'packages/contracts/package.json':{name:'contracts',exports:{'./native':'./src/native.ts','./frame':'./src/frame.ts'}},
    'apps/server/package.json':{name:'server',exports:{'.':'./src/main/index.ts','./testing':'./src/main/testing/index.ts',
      './preinstall':'./src/platform/plugins/snapshot.ts','./plugins':'./src/platform/plugins/index.ts'}},
    'packages/contracts/src/native.ts':'','packages/contracts/src/frame.ts':'',
    'apps/server/src/main/index.ts':'','apps/server/src/main/testing/index.ts':'','apps/server/src/platform/plugins/index.ts':'',
    'apps/server/src/platform/plugins/snapshot.ts':'',
    'distribution/build.mjs':"import 'server/preinstall'",
    [script]:"import 'contracts/native'\nconst host=import('server')",
  });
  mkdirSync(join(root,'node_modules'));
  symlinkSync(join(root,'packages/contracts'),join(root,'node_modules/contracts'));
  symlinkSync(join(root,'apps/server'),join(root,'node_modules/server'));
  assert.deepEqual(check(root,modules),[]);
  write('distribution/build.mjs',"\nimport 'server/plugins'");
  rejects(check(root,modules),'distribution/build.mjs','boundary','apps/server/src/platform/plugins/index.ts');
  write('distribution/build.mjs',"import 'server/preinstall'");
  for(const [name,reason,target] of [
    ['contracts/frame','boundary','packages/contracts/src/frame.ts'],
    ['server/plugins','boundary','apps/server/src/platform/plugins/index.ts'],
    ['server/testing','testing','apps/server/src/main/testing/index.ts'],
  ]){
    write(script,"\nimport '"+name+"'");
    rejects(check(root,modules),script,reason,target);
  }
});

test('public read and history types only', t=>{
  const {run,write}=fixture(t,{'agent/history.ts':'','world/read.ts':'','world/store.ts':'','world/state.ts':'',
    'threads/index.ts':"import type {H} from '../agent/history.js'",
    'provider/index.ts':"import {read} from '../world/read.js'"});
  assert.deepEqual(run(),[]);
  write('threads/index.ts',"\nimport {h} from '../agent/history.js'");
  rejects(run(),'threads/index.ts','boundary','agent/history.ts');
  for(const entry of ['store','state']) {
    write('provider/index.ts',"\nexport {h} from '../world/"+entry+".js'");
    rejects(run(),'provider/index.ts','boundary','world/'+entry+'.ts');
  }
});

test('forbidden directions include types',t=>{
  const {run,write}=fixture(t,{});
  for(const [a,b] of [['agent','world'],['sessions','threads'],['frame','host'],['page','admin'],
    ['session-route','world'],['session-runtime','plugin'],['agent','ui']]) {
    write(b+'/client.ts');
    for(const kind of ['','type']) {
      write(a+'/index.ts',"\nimport "+kind+" {X} from '../"+b+"/client.js'");
      rejects(run(),a+'/index.ts','boundary',b+'/client.ts');
    }
  }
});

test('external source, old dependencies, aliases, symlinks and config paths',t=>{
  const {root,run,write}=fixture(t,{'../old.ts':'','tsconfig.json':{compilerOptions:{paths:{legacy:['../old.ts']}}},
    'package.json':{dependencies:{bad:'link:../old'},scripts:{build:'node ../old.ts'}},
    '../node_modules/old/package.json':{types:'index.d.ts'},'../node_modules/old/index.d.ts':''});
  symlinkSync(join(root,'../old.ts'),join(root,'link.ts'));
  const old=join(root,'../old.ts');
  rejects(run(),'package.json','dependency','bad',1);
  for(const from of ['link.ts','tsconfig.json','package.json']) rejects(run(),from,from==='link.ts'?'symlink':'outside',old,1);
  for(const expr of ["import '../../old.js'","export {x} from '../../old.js'","import('legacy')",
    "require('../../old.js')","type T=import('../../old.js').T"]) {
    write('agent/index.ts','\n'+expr);
    rejects(run(),'agent/index.ts','outside',old);
  }
  write('agent/index.ts',"\nimport 'old'");
  rejects(run(),'agent/index.ts','outside',join(root,'../node_modules/old/index.d.ts'));
});

test('workspace packages require declared exported subpaths',t=>{
  const {root,run,write}=fixture(t,{
    'package.json':{type:'module',dependencies:{contracts:'workspace:*'}},
    'packages/contracts/package.json':{name:'contracts',type:'module',exports:{'./public':'./src/public.ts'}},
    'packages/contracts/src/public.ts':'','packages/contracts/src/private.ts':'',
    'frame/index.ts':"import 'contracts/public'",
  });
  mkdirSync(join(root,'node_modules'));
  symlinkSync(join(root,'packages/contracts'),join(root,'node_modules/contracts'));
  assert.deepEqual(run(),[]);
  write('frame/index.ts',"\nimport 'contracts/src/private.js'");
  rejects(run(),'frame/index.ts','unresolved','contracts/src/private.js');
  write('frame/index.ts',"\nimport '../packages/contracts/src/public.js'");
  rejects(run(),'frame/index.ts','package','packages/contracts/src/public.ts');
  write('package.json',{type:'module'});
  write('frame/index.ts',"\nimport 'contracts/public'");
  rejects(run(),'frame/index.ts','package','packages/contracts/src/public.ts');
});

test('dynamic loading, worker, test, star export, unknown, sqlite and ambiguous ownership',t=>{
  const {root,run,write}=fixture(t,{'world/read.ts':'','agent/a.test.ts':'','extra.ts':''});
  for(const [expr,reason,target] of [
    ['import(x)','dynamic','<dynamic>'],["require('node:sqlite')",'sqlite','node:sqlite'],
    ["export * from '../world/read.js'",'star','../world/read.js'],
    ["import './a.test.js'",'testing','agent/a.test.ts'],
    ["new Worker(new URL('../world/read.js',import.meta.url))",'worker','world/read.ts']]) {
    write('agent/index.ts','\n'+expr);
    rejects(run(),'agent/index.ts',reason,target);
  }
  rejects(run(),'extra.ts','unknown','extra.ts',1);
  rejects(check(root,[...rules,{path:'agent',imports:{}}]),'agent/index.ts','ambiguous','agent/index.ts',1);
});

test('module cycles include types, internal cycles require runtime edges',t=>{
  const {run,write}=fixture(t,{'agent/a.ts':"import './b.js'",'agent/b.ts':"import type {X} from './a.js'"});
  assert.deepEqual(run(),[]);
  write('agent/b.ts',"\nimport './a.js'");
  rejects(run(),'agent/a.ts','cycle','agent/a.ts:1 value → agent/b.ts | agent/b.ts:2 value → agent/a.ts',1);
  write('agent/b.ts',"import '../threads/db.js'");
  write('threads/db.ts',"import type {X} from '../agent/a.js'");
  rejects(run(),'agent/b.ts','cycle','agent/b.ts:1 value → threads/db.ts | threads/db.ts:1 type → agent/a.ts',1);
});

test('production Agent uses only template facilities and never the database or session internals',t=>{
  const base='apps/server/src/';
  const agent=base+'platform/agent/index.ts';
  const {run,write}=fixture(t,{[agent]:"import '../../infra/templates/index.js'",[base+'infra/templates/index.ts']:'',
    [base+'infra/sqlite/connection.ts']:''});
  assert.deepEqual(run(),[]);
  write(agent,"\nimport type {Database} from '../../infra/sqlite/connection.js'");
  rejects(run(),agent,'boundary',base+'infra/sqlite/connection.ts');
});

test('SQL belongs to the owning store, never to another module or its callers',t=>{
  const base='apps/server/src/platform/';
  const {run,write}=fixture(t,{[base+'threads/store/read.ts']:"const sql='SELECT id FROM entries'"});
  assert.deepEqual(run(),[]);
  for(const path of ['agent/read.ts','threads/read.ts']) {
    write(base+path,"\nconst sql='UPDATE entries SET status=?'");
    rejects(run(),base+path,'table','entries');
  }
});

test('models, preferences and presets remain independent',t=>{
  const {run,write}=fixture(t,{});
  const base='apps/server/src/platform/';
  for(const [a,b] of [['models','presets/index'],['agent','models/providers/pi'],['settings','models/index'],['presets','settings/index']]){
    write(base+b+'.ts');
    write(base+a+'/read.ts',"\nexport type {X} from '../"+b+".js'");
    rejects(run(),base+a+'/read.ts','boundary',base+b+'.ts');
  }
});

test('sessions cannot reach records or implementations and assembly cannot depend on concrete extensions',t=>{
  const {run,write}=fixture(t,{});
  const base='apps/server/src/platform/';
  for(const [a,b] of [['sessions','threads/index'],['session-runtime','models/providers/pi'],['agent','sessions/index'],['threads','session-runtime/index']]){
    write(base+b+'.ts');
    write(base+a+'/read.ts',"\nexport type {X} from '../"+b+".js'");
    rejects(run(),base+a+'/read.ts','boundary',base+b+'.ts');
  }
  write(base+'session-runtime/query.ts',"const sql='SELECT id FROM sessions'");
  rejects(run(),base+'session-runtime/query.ts','table','sessions',1);
});

test('world owns its four tables exclusively and extension data is only read via its public entry',t=>{
  const {run,write}=fixture(t,{});
  const base='apps/server/src/';
  for(const [a,b] of [['world/sessions','sessions'],['world/state','threads'],['platform/session-runtime','worlds'],['platform/agent','world_sessions']]){
    write(base+a+'/read.ts',"\nconst sql='SELECT id FROM "+b+"'");
    rejects(run(),base+a+'/read.ts','table',b);
  }
  write(base+'world/read/index.ts');
  for(const a of ['sessions','agent','session-runtime']) {
    write(base+'platform/'+a+'/test.ts',"\nimport '../../world/read/index.js'");
    rejects(run(),base+'platform/'+a+'/test.ts','boundary',base+'world/read/index.ts');
  }
});

test('world provider may consume read and extension types only, core cannot depend on this source',t=>{
  const {run,write}=fixture(t,{});
  const base='apps/server/src/';
  for(const path of ['world/store/index','world/sessions/index','platform/settings/index','platform/sessions/index']){
    write(base+path+'.ts');
    write(base+'world-provider/read.ts',"\nexport type {X} from '../"+path+".js'");
    rejects(run(),base+'world-provider/read.ts','boundary',base+path+'.ts');
  }
  write(base+'world-provider/index.ts');
  for(const a of ['threads','agent','session-runtime']) {
    write(base+'platform/'+a+'/read.ts',"\nimport '../../world-provider/index.js'");
    rejects(run(),base+'platform/'+a+'/read.ts','boundary',base+'world-provider/index.ts');
  }
});

test('script isolation and plugin host ports exclude data owners and application assemblies',t=>{
  const {run,write}=fixture(t,{});
  const base='apps/server/src/';
  for(const path of ['platform/threads/index','world/read/index','platform/plugins/store','platform/agent/index']){
    write(base+path+'.ts');
    write(base+'platform/plugin-runtime/call.ts',"\nimport '../../"+path+".js'");
    rejects(run(),base+'platform/plugin-runtime/call.ts','boundary',base+path+'.ts');
  }
  write(base+'platform/plugin-runtime/read.ts',"\nconst query='SELECT * FROM plugin_data'");
  rejects(run(),base+'platform/plugin-runtime/read.ts','table','plugin_data');
});

test('static UI validation belongs to contracts, world and plugin adapters remain independent',t=>{
  const {root,write}=fixture(t,{});
  const base='apps/server/src/',contracts='packages/contracts/src/stage.ts';
  write('apps/server/package.json',{dependencies:{contracts:'workspace:*'}});
  write('packages/contracts/package.json',{name:'contracts',type:'module',exports:{'./stage':'./src/stage.ts'}});
  mkdirSync(join(root,'node_modules'));
  symlinkSync(join(root,'packages/contracts'),join(root,'node_modules/contracts'));
  write(contracts,'export const slots=[]');
  for(const path of ['world/content','platform/plugins']){
    write(base+path+'/ui.ts',"import {slots} from 'contracts/stage'");
  }
  assert.deepEqual(check(root,modules),[]);
  for(const [from,to] of [['world/content','platform/session-runtime'],['world/content','platform/plugins'],
    ['platform/plugins','world/content'],['platform/plugins','platform/plugin-runtime'],['platform/session-runtime','platform/plugins']]){
    write(base+to+'/index.ts');
    write(base+from+'/invalid.ts',"\nimport '../../"+to+"/index.js'");
    rejects(check(root,modules),base+from+'/invalid.ts','boundary',base+to+'/index.ts');
  }
});

test('HTTP and startup cannot bypass public data or execute an agent directly',t=>{
  const {run,write}=fixture(t,{});
  const base='apps/server/src/';
  for(const path of ['world/store/index','platform/threads/store/index','platform/agent/index','world-provider/index']){
    write(base+path+'.ts');
    write(base+'api/sample.ts',"\nimport '../"+path+".js'");
    rejects(run(),base+'api/sample.ts','boundary',base+path+'.ts');
  }
  for(const name of ['api','main']){
    write(base+name+'/sample.ts',"\nconst query='SELECT * FROM entries'");
    rejects(run(),base+name+'/sample.ts','table','entries');
  }
});

test('the Frame, Host, compiler and UI SDK have no back door to each other',t=>{
  const {run,write}=fixture(t,{});
  for(const [a,b,path] of [
    ['apps/web/src/frame','../host/client/session','apps/web/src/host/client/session'],
    ['apps/web/src/host/stage','../../frame/channel','apps/web/src/frame/channel'],
    ['packages/sr-sdk/src','../../../apps/web/src/frame/channel','apps/web/src/frame/channel'],
    ['packages/sr-ui-compiler/src','../../../apps/server/src/main/index','apps/server/src/main/index'],
    ['apps/web/src/host/transport','../stage/index','apps/web/src/host/stage/index'],
  ]){
    write(path+'.ts');write(a+'/bypass.ts',"\nimport '"+b+".js'");
    rejects(run(),a+'/bypass.ts',a.startsWith('packages')?'package':'boundary',path+'.ts');
  }
});

test('native apps cannot reach through the server or link the other host',t=>{
  const {run}=fixture(t,{
    'apps/server/src/main/index.ts':'',
    'apps/server/src/platform/session-runtime/index.ts':'',
    'apps/desktop/src/service.ts':"\nimport '../../server/src/platform/session-runtime/index.js'",
    'apps/android/runtime/service.ts':"\nimport '../../desktop/src/service.js'",
  });
  rejects(run(),'apps/desktop/src/service.ts','package','apps/server/src/platform/session-runtime/index.ts');
  rejects(run(),'apps/android/runtime/service.ts','package','apps/desktop/src/service.ts');
});

test('web styles obey module ownership including inline imports and symlinks',t=>{
  const web='apps/web/src/',from=web+'frame/card.tsx';
  const {root,run,write}=fixture(t,{
    [web+'ui/markdown/default.css']:'',
    [web+'host/pages/settings/local.css']:'',
    [from]:"import css from '../ui/markdown/default.css?inline'",
  });
  assert.deepEqual(run(),[]);
  write(from,"\nimport '../host/pages/settings/local.css'");
  rejects(run(),from,'boundary',web+'host/pages/settings/local.css');
  symlinkSync(join(root,web+'host/pages/settings/local.css'),join(root,web+'frame/alias.css'));
  write(from,"\nimport './alias.css?inline'");
  rejects(run(),from,'boundary',web+'host/pages/settings/local.css');
});

test('Trace storage is private, consumers have only the observation contract',t=>{
  const root='apps/server/src/',platform=root+'platform/';
  const {run,write}=fixture(t,{
    [root+'infra/sqlite/connection.ts']:'',
    [platform+'trace/index.ts']:"import {openDatabase} from '../../infra/sqlite/connection.js'",
    [root+'main/compose.ts']:"import {createTrace} from '../platform/trace/index.js'",
    [root+'api/routes/traces.ts']:"import type {Trace} from '../../platform/trace/index.js'",
  });
  assert.deepEqual(run(),[]);
  write(platform+'agent/infer.ts',"\nimport type {Trace} from '../trace/index.js'");
  rejects(run(),platform+'agent/infer.ts','boundary',platform+'trace/index.ts');
  write(platform+'trace/db.ts',"\nconst query='SELECT * FROM entries'");
  rejects(run(),platform+'trace/db.ts','table','entries');
  write(root+'api/rows.ts',"\nconst query='SELECT * FROM trace_payloads'");
  rejects(run(),root+'api/rows.ts','table','trace_payloads');
});

test('skill discovery and execution use the public platform/skills entry point',t=>{
  const {root,write}=fixture(t,{});
  const base='apps/server/src/platform/';
  write(base+'skills/index.ts');
  write(base+'skills/tools.ts');
  write(base+'agent/provider.ts');
  write(base+'skills/adapter.ts',"import type {CapabilityProvider} from '../agent/provider.js'");
  for(const owner of ['plugins','session-runtime'])
    write(base+owner+'/index.ts',"import '../skills/index.js'");
  assert.deepEqual(check(root,modules),[]);
  for(const [from,to] of [['agent','skills/index'],['skills','plugins/index'],['skills','session-runtime/index'],['plugins','skills/tools']]){
    write(base+from+'/invalid.ts',"\nimport '../"+to+".js'");
    rejects(check(root,modules),base+from+'/invalid.ts','boundary',base+to+'.ts');
  }
});

test('publishers and SDK use the shared event contract while HTTP transports types only',t=>{
  const {root,write}=fixture(t,{});
  const dependency={'@sillyrealms/contracts':'workspace:*'};
  for(const folder of ['apps/server','packages/sr-sdk'])write(folder+'/package.json',{type:'module',dependencies:dependency});
  write('packages/contracts/package.json',{type:'module',name:'@sillyrealms/contracts',exports:{'./session-events':'./src/session-events.ts'}});
  write('packages/contracts/src/session-events.ts');
  mkdirSync(join(root,'node_modules/@sillyrealms'),{recursive:true});
  symlinkSync(join(root,'packages/contracts'),join(root,'node_modules/@sillyrealms/contracts'));
  const uses="\nimport {eventName} from '@sillyrealms/contracts/session-events'";
  for(const from of ['apps/server/src/platform/session-runtime','apps/server/src/platform/media','packages/sr-sdk/src'])
    write(from+'/events.ts',uses);
  const api='apps/server/src/api/subscriptions.ts';
  write(api,"import type {ProviderEvent} from '@sillyrealms/contracts/session-events'");
  assert.deepEqual(check(root,modules),[]);
  for(const from of [api,'apps/server/src/infra/script/invalid.ts','apps/server/src/platform/agent/invalid.ts']){
    write(from,uses);
    rejects(check(root,modules),from,'boundary','packages/contracts/src/session-events.ts');
  }
});

test('world sessions may use the pure run state rules, with storage and execution kept separate',t=>{
  const base='apps/server/src/';
  const {run,write}=fixture(t,{[base+'world/state/run.ts']:'',
    [base+'world/sessions/run-state.ts']:"import '../state/run.js'"});
  assert.deepEqual(run(),[]);
  for(const [from,to,path] of [
    ['world-provider','world/store/index','../world/store/index'],
    ['world/state','platform/threads/index','../../platform/threads/index'],
    ['platform/agent','world/state/run','../../world/state/run'],
  ]){
    write(base+to+'.ts');
    write(base+from+'/forbidden.ts',"\nimport '"+path+".js'");
    rejects(run(),base+from+'/forbidden.ts','boundary',base+to+'.ts');
  }
});

test('source metadata and provider identities use the public plugin contract only',t=>{
  const client='apps/web/src/host/client/plugins.ts';
  const readers=['world-provider','world/sessions','platform/presets'].map(p=>'apps/server/src/'+p+'/index.ts');
  const {root,write}=fixture(t,{
    'package.json':{type:'module'},
    'apps/server/package.json':{name:'server',dependencies:{contracts:'workspace:*'}},
    'apps/web/package.json':{name:'web',dependencies:{contracts:'workspace:*'}},
    'packages/contracts/package.json':{name:'contracts',exports:{'./plugin':'./src/plugin.ts','./private':'./src/private.ts'}},
    'packages/contracts/src/plugin.ts':'','packages/contracts/src/private.ts':'',
    [client]:"export type {PluginSource} from 'contracts/plugin'",
  });
  mkdirSync(join(root,'node_modules'));
  symlinkSync(join(root,'packages/contracts'),join(root,'node_modules/contracts'));
  for(const path of readers)write(path,"import {identity} from 'contracts/plugin'");
  assert.deepEqual(check(root,modules),[]);
  write(client,"\nimport {identity} from 'contracts/plugin'");
  for(const path of readers)write(path,"\nimport {identity} from 'contracts/private'");
  const errors=check(root,modules);
  rejects(errors,client,'boundary','packages/contracts/src/plugin.ts');
  for(const path of readers)rejects(errors,path,'boundary','packages/contracts/src/private.ts');
});

test('distribution browser tests share test fixtures without giving packaged code access to tests',t=>{
  const spec='distribution/authoring/package/stage.test.ts',source='distribution/sources/package/index.ts';
  const {root,write}=fixture(t,{
    'package.json':{type:'module'},
    'tests/fixtures/browser.ts':'','tests/fixtures/private.ts':'',
    [spec]:"import {browser} from '../../../tests/fixtures/browser.js'",
  });
  assert.deepEqual(check(root,modules),[]);
  write(source,"\nimport {browser} from '../../../tests/fixtures/browser.js'");
  write(spec,"\nimport {host} from '../../../tests/fixtures/private.js'");
  const errors=check(root,modules);
  rejects(errors,source,'testing','tests/fixtures/browser.ts');
  rejects(errors,spec,'boundary','tests/fixtures/private.ts');
});
