import {readActionPackage} from '../../../plugins/tests/inn-fixture.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import ts from 'typescript';
import {compileGraph,inspectModule} from '@sillyrealms/ui-compiler/modules';
import {createModuleLoader} from '../../../packages/sr-ui-compiler/src/loader.ts';

for(const name of ['Stage','WorldStory','ReadingPane','CharacterSprites','ActionSuggestions']) test('rejects retired '+name+' in component and npm resolution',()=>{
 const source="import Item from 'sillyrealms/stage-components/"+name+"';export default Item";
 assert.throws(()=>inspectModule(source,new Set(),new Set()),/不支持的依赖/);
});
test('reserves the platform SDK and qualified plugin paths from npm aliases', () => {
  for (const id of ['npm:@sillyrealms/sdk', 'npm:@sillyrealms/sdk/stage', 'npm:acme/weather/Panel']) {
    assert.throws(() => inspectModule("import Panel from '" + id + "'; export default Panel", new Set(), new Set()), /不支持的依赖/);
  }
});

test('a world resolves a qualified plugin import at module load and reports the missing component path', () => {
  const path = 'acme/weather/Panel';
  const component = "import Panel from 'acme/weather/Panel'; export default Panel";
  assert.deepEqual(inspectModule(component), [path]);
  const code = {WorldStage: ts.transpileModule(component, {
    compilerOptions:{module:ts.ModuleKind.CommonJS},
  }).outputText};
  const loadStage = modules => createModuleLoader(modules, {}, {},
    (source,module,require) => Function('module','exports','require',source)(module,module.exports,require))('WorldStage');
  assert.throws(() => loadStage(code), /组件不存在：acme\/weather\/Panel/);
  assert.equal(loadStage({...code,[path]:"module.exports.default = () => 'ready'"})(), 'ready');
});

test('plugin packages keep transitive TSX dependencies private and reject path traversal',async()=>{
  const {pluginComponents}=await import('@sillyrealms/ui-compiler/modules');
  const files={
    'cards/ActionList.tsx':"import Item from '../items/Item'; export default function List(){return <Item/>}",
    'items/Item.tsx':'export default function Item(){return null}',
  };
  const modules=pluginComponents([{id:'ActionList',path:'cards/ActionList.tsx'}],file=>files[file]);
  assert.equal(modules.length,2);
  assert.deepEqual(modules.filter(m=>!m.id.startsWith('$private')).map(m=>m.id),['ActionList']);
  assert.throws(()=>inspectModule("import Item from 'acme/demo/$private1';export default Item"));
  assert.throws(()=>pluginComponents([{id:'A',path:'A.tsx'}],()=>"import X from '../B'; export default X"));
});

test('settings permit package-local UI and exclude host and stage imports in nested components', async () => {
  const {pluginComponents} = await import('@sillyrealms/ui-compiler/modules');
  const files = { 'Setting.tsx': "import Form from './Form'; export default Form" };
  const compile = () => pluginComponents([{id:'Setting',path:'Setting.tsx'}], path => files[path]);
  files['Form.tsx'] = 'export default function Form(){return <input className="sr-input"/>}';
  assert.equal(compile().length, 2);
  files['Form.tsx']="import Item from 'acme/weather/Details'; export default Item";
  assert.equal(compile().length,2);
  files['Form.tsx']="import Item from 'sillyrealms/stage-components/WorldStory'; export default Item";
  assert.throws(compile,/不支持的依赖/);
});

test('the action settings render one ordered input per slot using the saved KV example', async () => {
  const {pluginComponents} = await import('@sillyrealms/ui-compiler/modules');
  const {renderToStaticMarkup} = await import('react-dom/server');
  const files=await readActionPackage();
  const modules=pluginComponents([{id:'Setting',path:'components/Setting.tsx'}],path=>files[path].toString());
  const code = Object.fromEntries(modules.map(({id, component}) => [id, ts.transpileModule(component, {
    fileName: id + '.tsx',
    compilerOptions: {jsx: ts.JsxEmit.React, module: ts.ModuleKind.CommonJS, esModuleInterop: true},
  }).outputText]));
  let count = 1;
  const sdk = {useSRPlugin:()=>({kv:{use(key) {
    if (key === 'maxItems') return [count, () => {}];
    assert.equal(key, 'formatExample.' + Math.min(count,4));
    return [['一条已保存的行动'], () => {}];
  }}})};
  const Setting = createModuleLoader(code, {}, {react: React, '@sillyrealms/sdk': sdk},
    (source, module, require) => Function('module', 'exports', 'require', source)(module, module.exports, require))('Setting');
  for (count = 1; count <= 5; count++) {
    const html = renderToStaticMarkup(React.createElement(Setting));
    assert.equal([...html.matchAll(/type="text"/g)].length, Math.min(count,4));
    assert.equal([...html.matchAll(/type="radio"/g)].length, 4);
    assert.match(html, /value="一条已保存的行动"/);
  }
});

test('SDK ownership follows each module including private imports, independent of its caller', () => {
  const code = {
    Card: "const own=require('@sillyrealms/sdk'); const child=require('acme/panel/Panel').default; module.exports.default=()=>[own,child()]",
    'acme/panel/Panel': "const own=require('@sillyrealms/sdk'); const part=require('./$private0').default; module.exports.default=()=>[own,part()]",
    'acme/panel/$private0': "const own=require('@sillyrealms/sdk'); module.exports.default=()=>own",
    'acme/other/Panel': "const own=require('@sillyrealms/sdk'); module.exports.default=()=>own",
  };
  const owners = {'acme/panel/Panel':'acme/panel','acme/panel/$private0':'acme/panel','acme/other/Panel':'acme/other'};
  const unbound = {};
  const evaluate = (source,module,require) => Function('module','require',source)(module,require);
  const load = createModuleLoader(code, {}, {'@sillyrealms/sdk':unbound}, evaluate, {owners,sdkForPlugin:id=>({id})});
  const [card, [panel, child]] = load('Card')();
  assert.equal(card, unbound);
  assert.equal(panel, child);
  assert.equal(child.id, 'acme/panel');
  assert.equal(load('acme/other/Panel')().id, 'acme/other');
  const preview = createModuleLoader(code, {}, {'@sillyrealms/sdk':unbound}, evaluate);
  assert.equal(preview('acme/other/Panel')(), unbound);
});

test('preview and stage traverse only their own module graph',async()=>{
  const sources=[
    {id:'Intro',component:"import Caption from './Caption';export default Caption"},
    {id:'Caption',component:'export default ()=>null'},
    {id:'Stage',component:"import Gauge from 'acme/meter/Gauge';export default Gauge"},
    {id:'Broken',component:'export default ('}
  ];
  const build=entries=>compileGraph(sources,entries,true,async source=>source);
  const intro=await build(['Intro']);
  assert.deepEqual(Object.keys(intro.code).sort(),['Caption','Intro']);
  assert.deepEqual(intro.imports,[]);
  assert.deepEqual(Object.keys(intro.errors),[]);
  const stage=await build(['Stage','Broken']);
  assert.deepEqual(stage.imports,['acme/meter/Gauge']);
  assert.deepEqual(Object.keys(stage.errors),['Broken']);
});
