import test from 'node:test';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { chrome, runBrowserFixture } from './browser-fixture.mjs';

const require = createRequire(import.meta.url);
for (const [layout, width] of [['sidebar', 1280], ['sheet', 600]]) {
  test('inn ledger uses the ' + layout + ' layout', { skip: !chrome }, async () => {
    await runBrowserFixture(fileURLToPath(new URL('fixtures/inn-slots.tsx', import.meta.url)), {
      alias: { react: require.resolve('react/package.json').replace(/\/package\.json$/, ''),
        '@sillyrealms/sdk': fileURLToPath(new URL('../../../packages/sr-sdk/src/stage/index.tsx', import.meta.url)) },
      define: { EXPECT_SHEET: String(layout === 'sheet') },
    }, width + ',900');
  });
}
