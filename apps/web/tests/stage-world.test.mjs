import {test} from 'node:test';
import assert from 'node:assert/strict';
import {loadStageWorld, loadStageRender, worldInfo} from '../src/features/worlds/stage-world.ts';

const world=()=>({
  id:'world/one',version:'1.0.0',contentKey:'one',
  info:{id:'world/one',name:'世界',characters:[],resources:[]},
  ui:{components:[{id:'stage',path:'sr-asset://components/stage.tsx'},{id:'bad',path:'sr-asset://components/bad.tsx'}],
  stage_main:'stage',message_rules:[{id:'card',roles:['assistant'],pattern:'card',replacement:{type:'component',component:'bad'}}]},
});

test('preview world info contains only metadata, character summaries and the public resource catalogue',()=>{
  const info=worldInfo({id:'inn',name:'客栈',characters:[{id:'host',name:'店主',prompt:'hidden'}],
    resources:[{type:'sprite',items:[]}],stateDefinition:{global:[{id:'weather',value:'sunny'}]}});
  assert.deepEqual(info,{id:'inn',name:'客栈',characters:[{id:'host',name:'店主',avatar:undefined}],resources:[{type:'sprite',items:[]}]});
});

test('stage world loads current V2 fields and package resources',async()=>{
  const item=world(),modules={code:{stage:'compiled'},errors:{bad:'broken source'}};
  const result=await loadStageWorld(item,undefined,{
    origin:'http://127.0.0.1:5176',
    loadComponents:async received=>{assert.equal(received,item);return modules;},
  });
  assert.equal(result.world,item);assert.equal(result.main,'stage');
  assert.deepEqual(result.modules,modules);
  assert.equal(result.assetBaseUrl,'http://127.0.0.1:5176/api/v1/assets/worlds/world%2Fone/');
  assert.deepEqual(result.rules,item.ui.message_rules);
  result.rules[0].pattern='changed';assert.equal(item.ui.message_rules[0].pattern,'card');
});

test('unused component errors remain local and an official stage needs no custom component',async()=>{
  const item={...world(),ui:null,stateDefinition:null};
  const result=await loadStageWorld(item,undefined,{
    origin:'https://web.test',
    loadComponents:async()=>({code:{},errors:{unused:'load failed'}}),
  });
  assert.equal(result.main,null);assert.deepEqual(result.rules,[]);
  assert.deepEqual(result.modules.errors,{unused:'load failed'});
});

test('aborted loading never compiles or returns a late world',async()=>{
  const item=world(),before=new AbortController();let compiled=0;before.abort();
  await assert.rejects(loadStageWorld(item,before.signal,{
    loadComponents:async()=>{compiled++;return {code:{},errors:{}};},
  }),{name:'AbortError'});
  assert.equal(compiled,0);
  const during=new AbortController();
  await assert.rejects(loadStageWorld(item,during.signal,{loadComponents:async()=>{during.abort();return {code:{},errors:{}};},
  }),{name:'AbortError'});
});

test('world identity and shape are checked before component loading',async()=>{
  let compiled=false;
  await assert.rejects(loadStageWorld('expected',undefined,{
  }),/世界响应格式无效/);
  assert.equal(compiled,false);
});

test('reconnect checks the current release without recompiling unchanged author content',async()=>{
  const first={...world(),version:'1.2.0'};
  const modules={code:{stage:'first'},errors:{bad:'old error'}};
  const original=await loadStageWorld(first,undefined,{loadComponents:async()=>modules});
  const renamed={...first,info:{...first.info,name:'Local name'}};
  const unchanged=await loadStageWorld(renamed,undefined,{
    previous:original,loadComponents:async()=>assert.fail('same release does not recompile'),
  });
  assert.equal(unchanged.modules,modules);
  assert.equal(unchanged.world.info.name,'Local name');
  const reinstalled={...renamed,contentKey:'new-install'};
  const refreshed=await loadStageWorld(reinstalled,undefined,{
    previous:unchanged,loadComponents:async()=>({code:{stage:'changed'},errors:{}}),
  });
  assert.equal(refreshed.modules.code.stage,'changed');
  const updated={...renamed,version:'1.3.0'};
  const compiled={code:{stage:'new content at the same file path'},errors:{}};
  const next=await loadStageWorld(updated,undefined,{
    previous:unchanged,loadComponents:async()=>compiled,
  });
  assert.equal(next.modules,compiled);
  assert.deepEqual(next.modules.errors,{});
  assert.equal(next.world.version,'1.3.0');
});

test('default SDK reader accepts independent plugins and rescue bypasses package compilation', async () => {
  const work = {...world(), id:'work', ui:{components:world().ui.components, message_rules:world().ui.message_rules}, info:{...world().info,id:'work',resources:[
    {type:'sprite',items:[{id:'calm',asset:'sr-asset://assets/calm.webp'}]},
    {type:'clue',items:[{id:'hall',asset:'sr-asset://assets/hall.webp'}]},
  ]}};
  const root = '$WorldStory', compiled = [];
  const deps = {
    origin: 'https://web.test',
    loadComponents: async () => { compiled.push('work'); return {code:{Stage:'local'},errors:{}}; },
    loadPackage: async () => { compiled.push('package'); return {code:{'acme/book/Book':'compiled'},errors:{},extensions:[{id:'book',slot:'story.after',owner:'acme/book',module:'acme/book/Book',component:'Book'}]}; },
  };
  const signal = new AbortController().signal;
  const result = await loadStageRender(work,false,false,signal,undefined,deps);
  assert.equal(result.render.world.id, work.id);
  assert.deepEqual(result.render.world.resources, [
    {type:'sprite',items:[{id:'calm',asset:'sr-asset://assets/calm.webp'}]},
    {type:'clue',items:[{id:'hall',asset:'sr-asset://assets/hall.webp'}]},
  ]);
  assert.equal(result.render.main, root);
  assert.equal(result.render.modules.code.Stage, 'local');
  assert.equal(result.render.modules.code[root], undefined);
  assert.equal(result.render.modules.extensions[0].module,'acme/book/Book');
  assert.deepEqual(result.render.rules, work.ui.message_rules);
  await loadStageRender(work,false,false,signal,result.sources,deps);
  assert.deepEqual(compiled, ['work','package','package']);
  work.ui.stage_main='Stage';
  work.ui.components.push({id:'Stage',path:'sr-asset://components/Stage.tsx'});
  const explicit = await loadStageRender(work,false,false,signal,undefined,deps);
  assert.equal(explicit.render.main, 'Stage');
  const recovery = await loadStageRender(work,true,false,signal,explicit.sources,deps);
  assert.deepEqual(explicit.render.world.resources, result.render.world.resources);
  assert.deepEqual(recovery.render.world.resources, result.render.world.resources);
  assert.equal(recovery.render.main, root);
  assert.deepEqual(recovery.render.rules, []);
  assert.deepEqual(recovery.render.modules.code,{});
  assert.deepEqual(recovery.render.modules.extensions,[]);
});

test('absent stage entries skip source reads and rule changes invalidate a same-version stage', async () => {
  const preview = world();
  preview.ui = {components:preview.ui.components};
  const first = await loadStageWorld(preview);
  assert.deepEqual(first.modules,{code:{},errors:{}});
  const rule = {id:'text',roles:['assistant'],pattern:'x',replacement:{type:'markdown',text:'hi'}};
  const changed = {...preview,contentKey:'updated',ui:{message_rules:[rule]}};
  const next = await loadStageWorld(changed,undefined,{previous:first});
  assert.deepEqual(next.rules,[rule]);
  assert.deepEqual(next.modules,{code:{},errors:{}});
  const cleared = await loadStageWorld({...changed,contentKey:'cleared',ui:null},undefined,{previous:next});
  assert.deepEqual(cleared.rules,[]);
});

test('rejects invalid and mixed UI before reusing previously compiled sources', async () => {
  const current = world();
  const previous = await loadStageWorld(current, undefined, {loadComponents:async()=>({code:{},errors:{}})});
  const {ui,...missing} = current;
  for (const value of [missing,{...current,stageComponent:null},{...current,ui:{message_rules:{rules:[]}}}]) {
    await assert.rejects(loadStageWorld(value,undefined,{previous}), /世界响应格式无效/);
  }
});

test('retains repeated world mounts in order ahead of plugins', async () => {
  const item = world();
  item.ui.stage_slots = ['header','sidebar'].map(slot=>({id:slot,slot,component:'stage'}));
  const result = await loadStageRender(item,false,false,new AbortController().signal,undefined,{
    origin:'https://web.test',loadComponents:async()=>({code:{},errors:{}}),
    loadPackage:async()=>({code:{},errors:{},extensions:[{id:'third',module:'plugin/entry'}]}),
  });
  assert.deepEqual(result.render.modules.extensions.map(m=>[m.id,m.module]),
    [['header','stage'],['sidebar','stage'],['third','plugin/entry']]);
});
