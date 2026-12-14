import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {chrome, runBrowserFixture} from './browser-fixture.mjs';

test('import shows both versions and only posts confirmation after the user chooses overwrite', {
  skip: chrome ? false : 'Set CHROME_PATH to run the browser component test',
}, async () => {
  await runBrowserFixture(fileURLToPath(new URL('fixtures/plugin-overwrite.tsx', import.meta.url)), {
    plugins: [{name:'omit-unmounted-settings-frame', setup(build) {
      build.onResolve({filter:/presets\/PresetStore$/}, () => ({path:'store',namespace:'fixture'}));
      build.onLoad({filter:/^store$/,namespace:'fixture'}, () => ({contents:'export const usePresetStore = () => ({refreshImported() {}})'}));
      build.onResolve({filter:/^\.\/setting-host$/}, () => ({path:'settings',namespace:'fixture'}));
      build.onLoad({filter:/.*/,namespace:'fixture'}, () => ({contents:'export const PluginSetting = () => null'}));
    }}],
  });
});
