import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {runBrowserFixture,chrome} from './browser-fixture.mjs';
import {readWorldFixture} from './fixtures/world-package.mjs';

test('plugin commands bind, edit and cancel in the inn stage', {skip:!chrome}, async () => {
  const {world} = await readWorldFixture('sr-world-xiaofanguan');
  await runBrowserFixture(fileURLToPath(new URL('./fixtures/plugin-command.tsx',import.meta.url)),{
    nodePaths:[fileURLToPath(new URL('../node_modules',import.meta.url))],
    loader:{'.css':'text','.module.css':'local-css'}, define:{'import.meta.env':'{}',
      INN:JSON.stringify({id:world.id,name:world.name,characters:world.characters,resources:world.resources})},
  },'390,780');
});
