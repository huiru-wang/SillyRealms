import { readFileSync } from 'node:fs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import ts from 'typescript';
import {inspectModule} from '@sillyrealms/ui-compiler/modules';
import {stageExports, stagePackage} from '@sillyrealms/ui-compiler/stage-package';
import {createModuleLoader} from '../../../packages/sr-ui-compiler/src/loader.ts';

test('a legacy qualified import binds the SDK reader independently of world-owned modules', () => {
  const reference=stagePackage+'/WorldStory';
  const sdkReader=()=>null;
  const code={Custom:'module.exports.default = require("'+reference+'").default',WorldStory:'module.exports.default=()=>null'};
  const load=createModuleLoader(code,{}, {[reference]:{default:sdkReader,__esModule:true}},
    (source,module,require)=>Function('module','exports','require',source)(module,module.exports,require));
  assert.equal(load('Custom'),sdkReader);
  assert.notEqual(load('WorldStory'),sdkReader);
  assert.throws(() => inspectModule("import X from 'sillyrealms/stage-components/StatePanel';export default X"));
  assert.throws(() => inspectModule("import X from 'sillyrealms/stage-components/VisualNovel';export default X"),
    /不支持的依赖：sillyrealms\/stage-components\/VisualNovel/);
});

for (const name of ['CharacterSprites', 'ActionSuggestions']) test('an installed stage with retired ' + name + ' still renders its other children', () => {
  const path = stagePackage + '/' + name;
  const source = `import React from 'react';import Slot from '${path}';export default function Stage(){return <main><p>Story</p><Slot/></main>}`;
  assert.ok(!stageExports.includes(name));
  assert.deepEqual(inspectModule(source), []);
  const code = ts.transpileModule(source, {fileName:'Stage.tsx', compilerOptions:{
    jsx:ts.JsxEmit.React, module:ts.ModuleKind.CommonJS, esModuleInterop:true,
  }}).outputText;
  const stage = createModuleLoader({Stage:code}, {}, {react:React}, (source,module,require) =>
    Function('module','exports','require',source)(module,module.exports,require))('Stage')();
  const [body, slot] = React.Children.toArray(stage.props.children);
  assert.equal(body.props.children, 'Story');
  assert.equal(slot.type, React.Fragment);
  assert.equal(React.Children.count(slot.props.children), 0);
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
  const modules=pluginComponents(['cards/ActionList.tsx'],file=>files[file]);
  assert.equal(modules.length,2);
  assert.deepEqual(modules.filter(m=>!m.id.startsWith('$private')).map(m=>m.id),['ActionList']);
  assert.throws(()=>inspectModule("import Item from 'acme/demo/$private1';export default Item"));
  assert.throws(()=>pluginComponents(['A.tsx'],()=>"import X from '../B'; export default X"));
});

test('settings permit package-local UI and exclude host and stage imports in nested components', async () => {
  const {pluginComponents} = await import('@sillyrealms/ui-compiler/modules');
  const files = { 'Setting.tsx': "import Form from './Form'; export default Form" };
  const compile = () => pluginComponents(['Setting.tsx'], path => files[path], 'setting');
  files['Form.tsx'] = 'export default function Form(){return <input className="sr-input"/>}';
  assert.equal(compile().length, 2);
  for (const dependency of ['react-dom/client', 'components/ui/Button', 'sillyrealms/stage-components/WorldStory', 'acme/weather/Details']) {
    files['Form.tsx'] = 'import Item from ' + JSON.stringify(dependency) + '; export default Item';
    assert.throws(compile, /插件设置不支持此依赖/);
  }
});

test('the action settings render one ordered input per slot using the saved KV example', async () => {
  const {pluginComponents} = await import('@sillyrealms/ui-compiler/modules');
  const {renderToStaticMarkup} = await import('react-dom/server');
  const root = new URL('../../../plugins/sillyrealms/action-suggestions/', import.meta.url);
  const modules = pluginComponents(['ui/setting/Setting.tsx'], file => readFileSync(new URL(file, root), 'utf8'), 'setting');
  const code = Object.fromEntries(modules.map(({id, component}) => [id, ts.transpileModule(component, {
    fileName: id + '.tsx',
    compilerOptions: {jsx: ts.JsxEmit.React, module: ts.ModuleKind.CommonJS, esModuleInterop: true},
  }).outputText]));
  let count = 1;
  const sdk = {usePluginKV(key) {
    if (key === 'maxItems') return [count, () => {}];
    assert.equal(key, 'formatExample.' + Math.min(count,4));
    return [['一条已保存的行动'], () => {}];
  }};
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
