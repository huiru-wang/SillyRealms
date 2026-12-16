import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {chrome,runBrowserFixture} from './browser-fixture.mjs';

test('creating or selecting a session closes the sidebar once without saving a preference', {
  skip:chrome ? false : 'Set CHROME_PATH to run the browser component test',
}, async()=>{
  await runBrowserFixture(fileURLToPath(new URL('fixtures/session-sidebar.tsx',import.meta.url)),
    {define:{'import.meta.env':'{}'}},'1280,800');
});
