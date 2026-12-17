import {readWorldFixture} from './fixtures/world-package.mjs';
import {mkdtemp, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {chrome,runBrowserFixture} from './browser-fixture.mjs';

test('driving stage shows each passenger caption once and removes it after the animation', {skip:!chrome}, async t=>{
  const {world,files}=await readWorldFixture('sr-world-driving-lesson');
  const folder=await mkdtemp(join(tmpdir(),'sr-driving-'));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  for (const [path,bytes] of Object.entries(files)) {
    if (path.startsWith('components/')) await writeFile(join(folder,path.slice(11)),bytes);
  }
  await writeFile(join(folder,'driving.cjs'),files['assets/sr-stage-npm.cjs']);
  const entry=world.ui.components.find(item=>item.id===world.ui.stage_main);
  const file = path => fileURLToPath(new URL(path,import.meta.url));
  for (const {id} of world.openings) await runBrowserFixture(file('./driving-dialogue.fixture.tsx'), {
    define:{ OPENING_ID:JSON.stringify(id) },
    loader:{'.css':'text','.module.css':'local-css'},
    nodePaths:[file('../node_modules')],
    alias:{
      'driving-bundle':join(folder,'driving.cjs'),
      'driving-stage':join(folder,entry.path.slice('sr-asset://components/'.length)),
      '@sillyrealms/sdk':file('../../../packages/sr-sdk/src/stage/index.tsx'),
      '@sr-world/driving-lesson':file('./driving-view.fixture.ts'),
    },
  }, '800,700', {sandboxed:true});
});
