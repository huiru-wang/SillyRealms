import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {chrome, runBrowserFixture} from './browser-fixture.mjs';

test('run state changes refresh the bound historical or latest hook', {skip: !chrome}, async () => {
  await runBrowserFixture(fileURLToPath(new URL('./fixtures/run-state-hook.tsx', import.meta.url)));
});
