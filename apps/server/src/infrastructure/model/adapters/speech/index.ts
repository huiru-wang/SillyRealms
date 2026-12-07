import { speechRegistry } from '../../speech.js';
import { minimaxSpeech } from './minimax.js';
import { doubaoSpeech } from './doubao.js';
import { elevenSpeech } from './elevenlabs.js';
import { fishSpeech } from './fish.js';
import { mimoSpeech } from './mimo.js';

export const speechModels = speechRegistry([
  {name: 'MiniMax CN', models: minimaxSpeech}, {name: 'Fish Audio', models: fishSpeech},
  {name: 'ElevenLabs', models: elevenSpeech}, {name: 'Xiaomi', models: mimoSpeech},
  {name: '豆包语音', models: doubaoSpeech},
]);
