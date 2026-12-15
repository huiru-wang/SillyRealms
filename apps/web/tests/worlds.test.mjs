import {fileURLToPath} from 'node:url';
import {chrome,runBrowserFixture} from './browser-fixture.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {worldAssetBaseUrl,safeImage} from '../src/features/worlds/resources.ts';
import {stageURL} from '../src/stage-url.ts';
const worldPreviewURL=(origin,host,nonce)=>stageURL({stage:{origin,entryPath:'/frame.html'}},host,nonce);
import {sessionOperations} from '../src/stage-host/commands.ts';
import {parseTags,libraryReturn} from '../src/features/worlds/management.ts';
import {readWorldDownload} from '../src/features/worlds/download.ts';
import {createPreviewCompiler} from '../src/features/worlds/preview-compilation-cache.ts';
test('world resource addresses retain the package directory and reject unsafe image paths',()=>{
 const base=worldAssetBaseUrl('http://127.0.0.1:5176','world');
 assert.equal(base,'http://127.0.0.1:5176/api/v1/assets/worlds/world/');
 assert.equal(safeImage('sr-asset://assets/cover.png',base),base+'assets/cover.png');
 assert.equal(safeImage('sr-asset://assets/../secret',base),undefined);
 assert.equal(safeImage('javascript:alert(1)',base),undefined);
 assert.equal(safeImage('sr-asset://worlds/other/assets/scene.png',base),'http://127.0.0.1:5176/api/v1/assets/worlds/other/assets/scene.png');
 assert.equal(safeImage('sr-asset://plugins/acme/reader/voices/a.wav',base),'http://127.0.0.1:5176/api/v1/assets/plugins/acme/reader/voices/a.wav');
 assert.equal(safeImage('data:image/png;base64,YQ==',base),'data:image/png;base64,YQ==');
 assert.equal(safeImage(null,base),undefined);
 assert.equal(safeImage('https://user:secret@example.com/image.png',base),undefined);
 assert.equal(safeImage('sr-asset://assets/封面.png',base),base+'assets/'+encodeURIComponent('封面.png'));
 assert.equal(safeImage('sr-asset://assets/cover.png','http://127.0.0.1/world-assets/old/'),undefined);
 assert.equal(safeImage('sr-asset://assets/a.png','http://127.0.0.1/api/v1/app-settings/'),undefined);
});
test('preview origins are isolated and HTTPS hosts cannot downgrade',()=>{
 const url=worldPreviewURL('http://127.0.0.1:5177','http://127.0.0.1:5176','nonce');
 assert.equal(url.pathname,'/frame.html');assert.equal(url.searchParams.get('hostOrigin'),'http://127.0.0.1:5176');
 for(const origin of ['http://127.0.0.1:5176','http://localhost/path','javascript:x'])assert.throws(()=>worldPreviewURL(origin,'http://127.0.0.1:5176','nonce'));
 assert.throws(()=>worldPreviewURL('http://localhost:5177','https://web.test','nonce'));
});
test('world previews query and update bound global state and require a session for Run reads',async()=>{
 const calls=[];
 const ops=sessionOperations(null,'world',async(path,options)=>{calls.push([path,JSON.parse(options.body)]);return []});
 const signal=new AbortController().signal,target={scope:'global'};
 await ops.dispatch('state.query',{target},signal);
 await ops.dispatch('state.update',{target,updates:[{path:'weather',value:'rain'}]},signal);
 assert.deepEqual(calls,[['v1/state/query',{scope:'global',worldId:'world'}],['v1/state/update',{scope:'global',worldId:'world',updates:[{path:'weather',value:'rain'}]}]]);
 await assert.rejects(ops.dispatch('runs.query',{},signal),/SESSION_UNAVAILABLE/);
 await assert.rejects(ops.dispatch('state.query',{target:{scope:'run'}},signal),/SESSION_UNAVAILABLE/);
 assert.equal(calls.length,2);
});
test('tag normalization is ordered and list navigation stays inside worlds',()=>{
 assert.deepEqual(parseTags(' 夜，海港\n夜, 山 '),['夜','海港','山']);
 assert.equal(libraryReturn('tag=a&tag=b%26c&tag=a'),'/worlds?tag=a&tag=b%26c');
 assert.equal(libraryReturn('q=港&tag=夜&redirect=https://evil.test'),'/worlds?tag=%E5%A4%9C');
});
test('downloads reject error envelopes and preserve JSON originals as attachments',async()=>{
 await assert.rejects(readWorldDownload(new Response(JSON.stringify({errorMessage:'世界不存在'}),{status:404}),'world.zip'),/世界不存在/);
 await assert.rejects(readWorldDownload(new Response('{}'),'world.zip'),/下载响应无效/);
 const file=await readWorldDownload(new Response('{"original":true}',{headers:{'Content-Type':'application/json','Content-Disposition':'attachment; filename="original.json"'}}),'fallback');
 assert.equal(file.filename,'original.json');assert.equal(await file.blob.text(),'{"original":true}');
});
test('preview compilation reuses content and invalidates edited sources or failed compilation',async()=>{
 let count=0;const compile=createPreviewCompiler(async sources=>{count++;return {code:{entry:sources[0].component},errors:sources[0].component==='bad'?{entry:'invalid'}:{}};});
 const source=[{id:'entry',component:'one'}];await compile('world',source);await compile('world',source);assert.equal(count,1);
 source[0].component='two';await compile('world',source);assert.equal(count,2);
 source[0].component='bad';await compile('world',source);await compile('world',source);assert.equal(count,4);
});

test('opening state previews preserve complete defaults and reject undeclared overrides',async()=>{
 const {openingStateRows}=await import('../src/features/worlds/opening-state.ts');
 const state={ run: [{ id: "coins", type:'number', value:3, description:'金币', rules:{coins:'交易'} }] };
 assert.deepEqual(openingStateRows(state, [{id: 'coins', value: 0}]),[{name:'coins',value:0,overridden:true}]);
 assert.equal(state.run[0].value,3);
 assert.throws(()=>openingStateRows(state, [{id: 'unknown', value: 1}]),/STATE_NOT_FOUND/);
});

test('world detail keeps the selected playable role and explicit empty defaults',async()=>{
 const {initialSessionSelection}=await import('../src/features/sessions/creation.ts');
 const world={openings:[{id:'start'}],characters:[{id:'first',user_selectable:true},{id:'chosen',user_selectable:true},{id:'npc'}],defaultPresetId:null};
 assert.deepEqual(initialSessionSelection(world,'chosen'),{opening:'start',character:'chosen',preset:''});
 assert.equal(initialSessionSelection(world).character,'first');
 assert.equal(initialSessionSelection(world,'npc').character,'');
 assert.equal(initialSessionSelection(world,'missing').character,'');
});

test('stage configuration uses an explicit isolated origin and keeps the management entry separate',async()=>{
 const {stageURL}=await import('../src/stage-url.ts');
 const {allowsEntry}=await import('../entry-policy.ts');
 const config={stage:{origin:'http://127.0.0.1:5177',entryPath:'/frame.html'},debug:false};
 const url=stageURL(config,'http://127.0.0.1:5176','nonce');
 assert.equal(url.origin,config.stage.origin);assert.equal(url.pathname,'/frame.html');
 assert.equal(url.searchParams.get('hostOrigin'),'http://127.0.0.1:5176');assert.equal(url.hash,'#nonce');
 assert.throws(()=>stageURL({...config,stage:{...config.stage,origin:'http://127.0.0.1:5176'}},'http://127.0.0.1:5176','nonce'));
 assert.throws(()=>stageURL(config,'https://web.test','nonce'));
 assert.equal(allowsEntry('/frame.html',true),true);assert.equal(allowsEntry('/frame.html',false),false);
 for(const path of ['/api','/api/v1/sessions','/index.html','/world-component.html','/'])assert.equal(allowsEntry(path,true),false);
 assert.equal(allowsEntry('/assets/frame.js',true),true);
});

test('LAN world and session frames accept only their paired Web host',async()=>{
 const {localOrigin}=await import('../src/local-origin.ts');
 const {stageHostOrigin}=await import('../src/stage-frame-protocol.ts');
 const web='http://192.168.1.21:5176';
 const stage=localOrigin(web,5177);
 const url=worldPreviewURL(stage,web,'nonce');
 assert.equal(url.origin,'http://192.168.1.21:5177');
 assert.equal(stageHostOrigin(url.search,stage,localOrigin(stage,5176)),web);
 assert.equal(stageHostOrigin('?hostOrigin=http://192.168.1.22:5176',stage,localOrigin(stage,5176)),null);
});

test('isolated build includes a single renderer document while management builds only its own entry',async()=>{
 const {loadConfigFromFile}=await import('vite');
 const isolated=await loadConfigFromFile({command:'build',mode:'world-preview'});
 const management=await loadConfigFromFile({command:'build',mode:'production'});
 assert.ok(isolated&&management);
 for(const {config} of [isolated,management]){
  assert.equal(config.clearScreen,false);
  assert.equal(config.server.host,'0.0.0.0');
  assert.equal(config.preview.host,'0.0.0.0');
 }
 assert.equal(management.config.server.proxy['/api'].changeOrigin,false);
 assert.equal(isolated.config.preview.proxy,undefined);
 const entries=isolated.config.build.rollupOptions.input;
 assert.ok(entries.stage.endsWith('/frame.html'));assert.deepEqual(Object.keys(entries),['stage']);
 assert.equal(isolated.config.server.proxy,undefined);
 assert.ok(management.config.build.rollupOptions.input.endsWith('/index.html'));
});

test('creation requires an explicit choice for multiple openings and never substitutes a missing selection',async()=>{
 const {initialSessionSelection}=await import('../src/features/sessions/creation.ts');
 const world={openings:[{id:'one'},{id:'two'}],characters:[{id:'traveler',user_selectable:true}],defaultPresetId:'preset'};
 assert.equal(initialSessionSelection(world).opening,'');
 assert.deepEqual(initialSessionSelection(world,'traveler','two'),{opening:'two',character:'traveler',preset:'preset'});
 assert.equal(initialSessionSelection(world,'traveler','missing').opening,'');
 assert.equal(initialSessionSelection({...world,openings:[]}).opening,'');
});

test('both session entry points respect the current opening and locked role',async()=>{
 const {openingCharacters,selectOpeningCharacter,initialSessionSelection}=await import('../src/features/sessions/creation.ts');
 const characters=[{id:'owner',user_selectable:true},{id:'npc'},{id:'lina',user_selectable:true}];
 const openings=[{id:'owner-only',user_character_ids:['owner']},{id:'both',user_character_ids:['lina','owner']},{id:'legacy'}];
 const world={characters,openings};
 const roles=opening=>openingCharacters(characters,opening);
 assert.deepEqual(roles(openings[2]).map(r=>r.id),['owner','lina']);
 assert.deepEqual(roles(openings[1]).map(r=>r.id),['lina','owner']);
 assert.equal(selectOpeningCharacter(roles(openings[1]))?.id,'lina');
 assert.equal(selectOpeningCharacter(roles(openings[1]),'owner')?.id,'owner');
 assert.equal(selectOpeningCharacter(roles(openings[0]),'lina')?.id,'owner');
 assert.equal(initialSessionSelection(world,'lina','both').character,'lina');
 assert.equal(initialSessionSelection(world,'lina','owner-only').character,'');
 assert.equal(initialSessionSelection(world).character,'');
 assert.deepEqual(roles(undefined),[]);
});

test('world tags preview a drag slot and persist only the final order', {
  skip: chrome ? false : 'Set CHROME_PATH to run the browser component test',
}, async () => {
  const entry = fileURLToPath(new URL('./fixtures/world-tag-bar.tsx', import.meta.url));
  for (const size of ['1280,800','375,700']) await runBrowserFixture(entry, {}, size);
});

test('world detail and stage require a single explicit UI object or null',async()=>{
  const {requestWorldDetail} = await import('../src/features/worlds/api/worlds.ts');
  const read = fields => requestWorldDetail('unused',{},async()=>({item:{id:'w',contentKey:'key',specVersion:'0.8',...fields}}));
  for (const ui of [null,{}, {components:[],stage_slots:[],message_rules:[]}]) {
    assert.deepEqual((await read({ui})).item.ui,ui);
  }
  const invalid = [[],{stage_main:null},{settings:'settings.tsx'},{components:[{id:'x',component:'inline'}]},
    {message_rules:{rules:[]}},{stage_slots:[{id:'x',component:'A',slot:'wrong'}]},
    {message_rules:[{id:'x',roles:['assistant'],pattern:'x',replacement:{type:'html',content:'legacy'}}]}];
  for (const fields of [{},...invalid.map(ui=>({ui})),...['components','stageComponent','stageExtensions','messageRender'].map(key=>({ui:null,[key]:null}))]) {
    await assert.rejects(read(fields),{errorCode:'INVALID_RESPONSE'});
  }
});
