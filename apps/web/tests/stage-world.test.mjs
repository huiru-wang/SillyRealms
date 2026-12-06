import {test} from 'node:test';
import assert from 'node:assert/strict';
import {loadStageWorld, loadStageRender, worldInfo} from '../src/features/worlds/stage-world.ts';

const world=()=>({
  id:'world/one',publication:{release:{version:'1.0.0'}},revision:2,name:'世界',characters:[],openings:[],components:[{id:'stage',path:'components/stage.tsx'},{id:'bad',path:'components/bad.tsx'}],
  stageComponent:'stage',messageRender:{rules:[{id:'card',roles:['assistant'],pattern:'card',replacement:{type:'component',component:'bad'}}]},
  stateDefinition:{ global: [{ id: "weather", value:'clear', rules:{weather:'private'} }], run: [{ id: "coins", value:8 }] },
});

test('stage world loads current V2 fields, package resources and a minimal state manifest',async()=>{
  const item=world(),calls=[],modules={code:{stage:'compiled'},errors:{bad:'broken source'}};
  const result=await loadStageWorld(item.id,undefined,{
    origin:'http://127.0.0.1:5176',
    request:async(path,options)=>{calls.push({path,options});return {item};},
    loadComponents:async received=>{assert.equal(received,item);return modules;},
  });
  assert.equal(calls[0].path,'v1/worlds/world%2Fone');
  assert.equal(result.world,item);assert.equal(result.main,'stage');
  assert.deepEqual(result.modules,modules);
  assert.deepEqual(result.state,{scopes:{global:{weather:true},run:{coins:true}}});
  assert.equal(JSON.stringify(result.state).includes('private'),false);
  assert.equal(result.assetBaseUrl,'http://127.0.0.1:5176/api/v1/worlds/world%2Fone/resources/');
  assert.deepEqual(result.rules,item.messageRender.rules);
  result.rules[0].pattern='changed';assert.equal(item.messageRender.rules[0].pattern,'card');
});

test('unused component errors remain local and an official stage needs no custom component',async()=>{
  const item={...world(),stageComponent:null,messageRender:null,stateDefinition:null,components:null};
  const result=await loadStageWorld(item.id,undefined,{
    origin:'https://web.test',request:async()=>({item}),
    loadComponents:async()=>({code:{},errors:{unused:'load failed'}}),
  });
  assert.equal(result.main,null);assert.deepEqual(result.rules,[]);assert.deepEqual(result.state,{scopes:{}});
  assert.deepEqual(result.modules.errors,{unused:'load failed'});
});

test('aborted loading never compiles or returns a late world',async()=>{
  const item=world(),before=new AbortController();let compiled=0;
  await assert.rejects(loadStageWorld(item.id,before.signal,{
    request:async()=>{before.abort();return {item};},
    loadComponents:async()=>{compiled++;return {code:{},errors:{}};},
  }),{name:'AbortError'});
  assert.equal(compiled,0);
  const during=new AbortController();
  await assert.rejects(loadStageWorld(item.id,during.signal,{
    request:async()=>({item}),loadComponents:async()=>{during.abort();return {code:{},errors:{}};},
  }),{name:'AbortError'});
});

test('world identity and shape are checked before component loading',async()=>{
  let compiled=false;
  await assert.rejects(loadStageWorld('expected',undefined,{
    request:async()=>({item:world()}),loadComponents:async()=>{compiled=true;return {code:{},errors:{}};},
  }),/世界响应格式无效/);
  assert.equal(compiled,false);
});

test('reconnect checks the current release without recompiling unchanged author content',async()=>{
  const first={...world(),publication:{release:{version:'1.2.0'}}};
  const modules={code:{stage:'first'},errors:{bad:'old error'}};
  const original=await loadStageWorld(first.id,undefined,{request:async()=>({item:first}),loadComponents:async()=>modules});
  const renamed={...first,name:'Local name',revision:99};
  const unchanged=await loadStageWorld(first.id,undefined,{
    previous:original,request:async()=>({item:renamed}),loadComponents:async()=>assert.fail('same release does not recompile'),
  });
  assert.equal(unchanged.modules,modules);
  assert.equal(unchanged.world.name,'Local name');
  const reinstalled={...renamed,contentKey:'new-install'};
  const refreshed=await loadStageWorld(first.id,undefined,{
    previous:unchanged,request:async()=>({item:reinstalled}),loadComponents:async()=>({code:{stage:'changed'},errors:{}}),
  });
  assert.equal(refreshed.modules.code.stage,'changed');
  const updated={...renamed,publication:{release:{version:'1.3.0'}}};
  const compiled={code:{stage:'new content at the same file path'},errors:{}};
  const next=await loadStageWorld(first.id,undefined,{
    previous:unchanged,request:async()=>({item:updated}),loadComponents:async()=>compiled,
  });
  assert.equal(next.modules,compiled);
  assert.deepEqual(next.modules.errors,{});
  assert.equal(next.world.publication.release.version,'1.3.0');
});

test('default SDK reader accepts independent plugins and rescue bypasses package compilation', async () => {
  const work = {...world(), id:'work', stageComponent:null, resources:[
    {type:'sprite',prompt:'Author group',items:[{id:'calm',asset:'sr-asset://assets/calm.webp',prompt:'Author note'}]},
    {type:'clue',prompt:'Evidence',items:[{id:'hall',asset:'sr-asset://assets/hall.webp',prompt:'Author note'}]},
  ]};
  const root = 'sillyrealms/stage-components/Stage', compiled = [];
  const deps = {
    origin: 'https://web.test',
    request: async path => { assert.equal(path, 'v1/worlds/work'); return {item:work}; },
    loadComponents: async () => { compiled.push('work'); return {code:{Stage:'local'},errors:{}}; },
    loadPackage: async () => { compiled.push('package'); return {code:{'acme/book/Book':'compiled'},errors:{},extensions:[{id:'book',slot:'story.after',owner:'acme/book',module:'acme/book/Book',component:'Book'}]}; },
  };
  const signal = new AbortController().signal;
  const result = await loadStageRender(work.id,false,false,signal,undefined,deps);
  assert.equal(result.render.world.id, work.id);
  assert.deepEqual(worldInfo(work).resources, []);
  assert.deepEqual(result.render.world.resources, [
    {type:'sprite',items:[{id:'calm',asset:'sr-asset://assets/calm.webp'}]},
    {type:'clue',items:[{id:'hall',asset:'sr-asset://assets/hall.webp'}]},
  ]);
  assert.equal(result.render.main, root);
  assert.equal(result.render.modules.code.Stage, 'local');
  assert.equal(result.render.modules.code[root], undefined);
  assert.equal(result.render.modules.extensions[0].module,'acme/book/Book');
  assert.equal(result.render.stageBaseUrl, null);
  assert.deepEqual(result.render.rules, work.messageRender.rules);
  await loadStageRender(work.id,false,false,signal,result.sources,deps);
  assert.deepEqual(compiled, ['work','package','package']);
  work.stageComponent='Stage';
  const explicit = await loadStageRender(work.id,false,false,signal,undefined,deps);
  assert.equal(explicit.render.main, 'Stage');
  assert.equal(explicit.render.stageBaseUrl, explicit.render.assetBaseUrl);
  const recovery = await loadStageRender(work.id,true,false,signal,explicit.sources,deps);
  assert.deepEqual(explicit.render.world.resources, result.render.world.resources);
  assert.deepEqual(recovery.render.world.resources, result.render.world.resources);
  assert.equal(recovery.render.main, root);
  assert.deepEqual(recovery.render.rules, []);
  assert.deepEqual(recovery.render.modules.code,{});
  assert.deepEqual(recovery.render.modules.extensions,[]);
});
