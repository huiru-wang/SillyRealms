import test from 'node:test';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {transform} from 'esbuild';
import {pluginComponents, compileGraph} from '@sillyrealms/ui-compiler/modules';
import {chrome, runBrowserFixture} from './browser-fixture.mjs';

test('TTS package components share profiles, release previews and bind author controls', {skip:!chrome}, async () => {
  const source = new URL('../../../plugins/tts/',import.meta.url);
  const manifest = JSON.parse(readFileSync(new URL('manifest.json',source),'utf8'));
  const modules = pluginComponents([{id:'Setting',path:'components/Settings.tsx'},...manifest.components.map(
    ({id,path}) => ({id,path:path.slice('sr-asset://'.length)}))], path => readFileSync(new URL(path,source),'utf8'));
  const compiled = await compileGraph(modules,undefined,false,async text =>
    (await transform(text,{loader:'tsx',jsx:'transform',format:'cjs'})).code);
  if (Object.keys(compiled.errors).length) throw Error(JSON.stringify(compiled.errors));
  for (const [theme, size] of [['theme-dark','420,800'], ['theme-light','960,800']]) await runBrowserFixture(fileURLToPath(new URL('./tts-components.fixture.tsx',import.meta.url)),{
    define:{TTS_THEME:JSON.stringify(theme),TTS_COMPILED:JSON.stringify(compiled.code)},
  },size,{sandboxed:true});
});
