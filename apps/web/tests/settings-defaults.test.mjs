import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { chrome, runBrowserFixture } from './browser-fixture.mjs';

test(
  'changing the default model saves just that field, notifies and recovers on failure',
  { skip: !chrome },
  async () => {
    await runBrowserFixture(fileURLToPath(new URL('fixtures/settings-defaults.tsx', import.meta.url)), {
      loader: { '.css': 'text', '.module.css': 'local-css' },
      define: { 'import.meta.env': '{}' },
    });
  },
);
