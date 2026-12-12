import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {chrome,runBrowserFixture} from './browser-fixture.mjs';

test('driving stage shows each passenger caption once and removes it after the animation', {skip:!chrome}, async()=>{
  const file = path => fileURLToPath(new URL(path,import.meta.url));
  await runBrowserFixture(file('./driving-dialogue.fixture.tsx'), {
    nodePaths:[file('../node_modules')],
    alias:{
      '@sillyrealms/sdk':file('../../../packages/sr-sdk/src/stage/context.tsx'),
      '@sr-world/driving-lesson':file('./driving-view.fixture.ts'),
    },
  }, '800,700', {sandboxed:true});
});
