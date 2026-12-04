import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import React from 'react';
import ts from 'typescript';
import {inspectModule, moduleGraph} from '@sillyrealms/ui-compiler/modules';
import {defaultStage, stageExports, stagePackage} from '@sillyrealms/ui-compiler/stage-package';
import {createModuleLoader} from '../../../packages/sr-ui-compiler/src/loader.ts';

test('installed stage resolves its own components when the world uses the same local IDs', () => {
  const sources = stageExports.map(id => ({
    id, component: readFileSync(new URL('../../../data/components/' + stagePackage + '/' + id + '.tsx', import.meta.url), 'utf8'),
  }));
  moduleGraph(sources);
  const code = Object.fromEntries(sources.map(({id,component}) => [stagePackage + '/' + id, ts.transpileModule(component, {
    compilerOptions:{jsx:ts.JsxEmit.React, module:ts.ModuleKind.CommonJS, target:ts.ScriptTarget.ES2022, esModuleInterop:true},
    fileName:id+'.tsx',
  }).outputText]));
  code.WorldStory = 'module.exports.default = function LocalStory() {}';
  code.Custom = 'module.exports.default = require("sillyrealms/stage-components/WorldStory").default';
  const load = createModuleLoader(code, {}, {react:React,'@sillyrealms/sdk':{}},
    (source,module,require) => Function('module','exports','require',source)(module,module.exports,require));
  const root = load(defaultStage)();
  const children = React.Children.toArray(root.props.children);
  assert.equal(children.length, 1);
  const [pane] = children;
  const [story] = React.Children.toArray(pane.props.children);
  assert.equal(story.type, load('Custom'));
  assert.notEqual(story.type, load('WorldStory'));
  assert.equal(React.Children.count(pane.props.children), 1);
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
