import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {chrome,runBrowserFixture} from './browser-fixture.mjs';

test('driving portrait binds the global voice and stage separates passenger captions from queued speech', {skip:!chrome}, async()=>{
  const file = path => fileURLToPath(new URL(path,import.meta.url));
  const world = '../../../data/initial/worlds/driving-lesson/';
  const plugin = '../../../plugins/tts/components/';
  await runBrowserFixture(file('./driving-dialogue.fixture.tsx'), {
    nodePaths:[file('../node_modules')],
    alias:{
      '@sillyrealms/sdk':file('./driving-dialogue-sdk.fixture.tsx'),
      '@sr-world/driving-lesson/speech':file(world+'game/speech.js'),
      '@sr-world/driving-lesson':file('./driving-view.fixture.ts'),
      'sillyrealms/tts/SpeechPlayer':file(plugin+'SpeechPlayer.tsx'),
      'sillyrealms/tts/VoiceProfiles':file(plugin+'VoiceProfiles.tsx'),
    },
  }, '800,700', {sandboxed:true});
});
