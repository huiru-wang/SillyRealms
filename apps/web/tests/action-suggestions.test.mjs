import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {transform} from 'esbuild';
import {chrome, runBrowserFixture} from './browser-fixture.mjs';

test('mounted action buttons recover committed records after re-entry and reconnect', {
  skip: chrome ? false : 'Set CHROME_PATH to run the browser component test',
}, async t => {
  const source = await readFile(new URL('../../../plugins/sillyrealms/action-suggestions/components/ActionList.tsx', import.meta.url), 'utf8');
  const {code} = await transform(source, {loader:'tsx',format:'cjs',jsx:'transform'});
  const stdout = await runBrowserFixture(fileURLToPath(new URL('fixtures/action-suggestions.tsx',import.meta.url)),{
    define:{ACTION_MODULE:JSON.stringify(code)},
  });
  t.diagnostic(stdout.match(/batch: (refreshed|retained)/)?.[0] ?? 'No batched regeneration observation');
});
