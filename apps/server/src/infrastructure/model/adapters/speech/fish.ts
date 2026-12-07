import { z } from 'zod';
import { bearer, model, mp3, voice } from './model.js';
import { bytes, post } from './transport.js';

const formats = [44100,32000].flatMap(rate => [128000,64000,192000].map(bitrate => mp3(rate, bitrate)));
const parameters = z.strictObject({voiceId: voice, speed: z.number().min(0.5).max(2).optional(),
  extensions: z.strictObject({'fish.speech.v1': z.strictObject({
    temperature: z.number().min(0).max(1).optional(), topP: z.number().min(0).max(1).optional(),
  })}).optional()});
export const fishSpeech = ['s3-pro','s3-pro-free','s2.1-pro','s2.1-pro-free','s2-pro','s1','drama-3'].map(id =>
  model('fish-audio', id, 'fish-tts', {outputs: {stream: formats}, maxCharacters: 10000, probe: {}, probeInput: 'voiceId'}, parameters,
  async function* ({text, params, key, format, signal}) {
    const sampling = params.extensions?.['fish.speech.v1'];
    const response = await post('https://api.fish.audio/v1/tts', {...bearer(key), model: id}, {
      text, reference_id: params.voiceId, temperature: sampling?.temperature, top_p: sampling?.topP, format: 'mp3', sample_rate: format.sampleRateHz, mp3_bitrate: format.bitrateBps! / 1000,
      prosody: params.speed === undefined ? undefined : {speed: params.speed},
    }, signal);
    yield* bytes(response);
  }));
