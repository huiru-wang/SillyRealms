import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {chrome, runBrowserFixture} from './browser-fixture.mjs';

test('state changes refresh only the bound global or session hook', {skip: !chrome}, async () => {
  await runBrowserFixture(fileURLToPath(new URL('./fixtures/state-hook.tsx', import.meta.url)));
});
