import test from 'node:test';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { chrome, runBrowserFixture } from './browser-fixture.mjs';

import {readWorldFixture} from './fixtures/world-package.mjs';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
const require = createRequire(import.meta.url);
for (const [layout, width] of [['sidebar', 1280], ['sheet', 600]]) {
  test('inn ledger uses the ' + layout + ' layout', { skip: !chrome }, async t => {
    const {files}=await readWorldFixture('sr-world-xiaofanguan');
    const folder=await mkdtemp(join(tmpdir(),'sr-inn-slot-'));
    t.after(()=>rm(folder,{recursive:true,force:true}));
    for(const [path,data] of Object.entries(files)) if(path.startsWith('components/')) await writeFile(join(folder,path.slice(11)),data);
    await writeFile(join(folder,'world.json'),files['world.json']);
    await runBrowserFixture(fileURLToPath(new URL('fixtures/inn-slots.tsx', import.meta.url)), {
      alias: { 'inn-fixture':folder, react: require.resolve('react/package.json').replace(/\/package\.json$/, ''),
        '@sillyrealms/sdk': fileURLToPath(new URL('../../../packages/sr-sdk/src/stage/index.tsx', import.meta.url)) },
      define: { EXPECT_SHEET: String(layout === 'sheet') },
    }, width + ',900');
  });
}
