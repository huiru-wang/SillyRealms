import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { chrome, runBrowserFixture } from './browser-fixture.mjs';

for (const size of ['1280,800', '390,840']) {
  test(
    'preset library drafts, instructions, preview, revision conflicts and navigation at ' + size,
    { skip: !chrome },
    async () => {
      await runBrowserFixture(
        fileURLToPath(new URL('fixtures/preset-editor.tsx', import.meta.url)),
        { define: { 'import.meta.env': '{}' } },
        size,
      );
    },
  );
}
