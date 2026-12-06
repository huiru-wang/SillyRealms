import { readInnFixture } from './inn-fixture.mjs';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { transform } from 'esbuild';
import { chrome, runBrowserFixture } from '../../apps/web/tests/browser-fixture.mjs';

test('mounted portrait group loads inn art, replaces the cast, resizes and recovers', {
  skip: chrome ? false : 'Chrome unavailable',
}, async () => {
  const source = await readFile(new URL('../sillyrealms/character-sprite/components/CharacterSprite.tsx', import.meta.url), 'utf8');
  const { code } = await transform(source, { loader: 'tsx', format: 'cjs', jsx: 'transform' });
  const button = await readFile(new URL('../sillyrealms/character-sprite/components/CharacterSpriteButton.tsx', import.meta.url), 'utf8');
  const buttonModule = await transform(button, {loader:'tsx', format:'cjs', jsx:'transform'});
  const {world, files} = await readInnFixture();
  const assets = {};
  for (const group of world.resources) for (const item of group.items) {
    if (['li-yuer:counting', 'keeper:tea', 'li-niaoer:serving'].includes(item.id)) {
      const bytes = files[item.asset.slice('sr-asset://'.length)];
      assets[item.asset] = 'data:image/webp;base64,' + bytes.toString('base64');
    }
  }
  await runBrowserFixture(fileURLToPath(new URL('portrait-stage.tsx', import.meta.url)), {
    loader: { '.module.css': 'local-css', '.css': 'text' },
    nodePaths: [fileURLToPath(new URL('../../apps/web/node_modules', import.meta.url))],
    define: { 'import.meta.env': '{}', INN_WORLD: JSON.stringify({characters: world.characters, resources:world.resources}), BUTTON_MODULE: JSON.stringify(buttonModule.code), PORTRAIT_MODULE: JSON.stringify(code), INN_ASSETS: JSON.stringify(assets) },
  }, '390,780');
});
