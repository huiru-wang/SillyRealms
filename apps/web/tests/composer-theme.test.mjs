import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {chrome,runBrowserFixture} from './browser-fixture.mjs';

test('SDK theme rules paint command surfaces and survive frame appearance changes', {skip:!chrome}, async () => {
  const entry = fileURLToPath(new URL('./fixtures/composer-theme.tsx',import.meta.url));
  for (const size of ['375,700','1280,800']) await runBrowserFixture(entry,{},size);
});

test('public shared control rules reach their painted nodes and portals', {skip:!chrome}, async () => {
  const entry = fileURLToPath(new URL('./fixtures/theme-controls.tsx',import.meta.url));
  await runBrowserFixture(entry,{},'1280,800');
});
