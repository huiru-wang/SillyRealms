import { z } from 'zod';
import { AppError } from '../../../../platform/errors.js';
import { model, mp3, voice } from './model.js';
import { decodeAudio, events, post } from './transport.js';

const controls = z.strictObject({loudnessRate: z.number().int().min(-50).max(100).optional(),
  timestamps: z.boolean().optional()});
const parameters = (classic: boolean) => z.strictObject({voiceId: voice, speed: z.number().min(0.5).max(2).optional(),
  extensions: z.strictObject({'doubao.speech.v1': classic ? controls : controls.omit({timestamps: true})}).optional()});
const packet = z.object({code: z.number(), data: z.string().nullish(), sentence: z.json().optional(), usage: z.object({text_words: z.number().nonnegative()}).optional()});
export const doubaoSpeech = ['seed-tts-2.0','seed-tts-1.0','seed-tts-1.0-concurr','seed-icl-2.0','seed-icl-1.0','seed-icl-1.0-concurr'].map(id =>
  model('doubao', id, 'doubao-tts-sse', {outputs: {stream: [mp3(24000)]}, maxCharacters: 10000, inputKinds: id.includes('1.0') ? ['text', 'ssml'] : ['text'],
    ...(id.startsWith('seed-icl') ? {probe: {}, probeInput: 'voiceId' as const}
      : {probe: {voiceId: id === 'seed-tts-2.0' ? 'zh_female_vv_uranus_bigtts' : 'zh_female_shuangkuaisisi_moon_bigtts'}})}, parameters(id.includes('1.0')),
  async function* ({text, inputKind, params, key, signal, onEvent}) {
    const settings = params.extensions?.['doubao.speech.v1'];
    const timestamps = settings && 'timestamps' in settings ? settings.timestamps : undefined;
    const response = await post('https://openspeech.bytedance.com/api/v3/tts/unidirectional/sse',
      {'X-Api-Key': key, 'X-Api-Resource-Id': id}, {
        user: {uid: 'sillyrealms'}, req_params: {[inputKind]: text, speaker: params.voiceId, audio_params: {
          format: 'mp3', sample_rate: 24000, loudness_rate: settings?.loudnessRate, enable_timestamp: timestamps, speech_rate: params.speed === undefined ? undefined : Math.round((params.speed - 1) * 100),
        }},
      }, signal);
    for await (const event of events(response)) {
      const value = packet.parse(JSON.parse(event));
      if (value.code === 20000000) {
        if (value.usage) onEvent?.({type: 'usage', data: {characters: value.usage.text_words}});
        return;
      }
      if (value.code !== 0) throw new AppError('PROVIDER_ERROR');
      if (timestamps && value.sentence) onEvent?.({type: 'sentence', data: value.sentence});
      if (value.data) yield decodeAudio(value.data, 'base64');
    }
    throw new AppError('MODEL_OUTPUT_INCOMPLETE');
  }));
