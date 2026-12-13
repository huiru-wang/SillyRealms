import { z } from 'zod';
import { checkedMedia, invalidOutput, postJson } from '../media.js';
import { definition, speed, text, voice } from './definition.js';

const languages = {
  zh: 'Chinese',
  'zh-CN': 'Chinese',
  yue: 'Chinese,Yue',
  en: 'English',
  ja: 'Japanese',
  ko: 'Korean',
  fr: 'French',
  de: 'German',
  es: 'Spanish',
} as const;
const options = z.strictObject({
  speed: speed.optional(),
  outputMimeType: z.literal('audio/mpeg').optional(),
  language: z.enum(Object.keys(languages) as [keyof typeof languages]).optional(),
  sampleRateHz: z
    .union([z.literal(8000), z.literal(16000), z.literal(22050), z.literal(24000), z.literal(32000), z.literal(44100)])
    .optional(),
});
const controls = z.strictObject({
  bitrate: z.union([z.literal(32000), z.literal(64000), z.literal(128000), z.literal(256000)]).optional(),
  volume: z.number().positive().max(10).optional(),
  pitch: z.int().min(-12).max(12).optional(),
});
const base = { text: text(9999), options: options.optional() };
const schema = z.union([
  z.strictObject({ ...base, voiceId: voice, providerOptions: controls.optional() }),
  z.strictObject({
    ...base,
    providerOptions: controls.extend({
      timbreWeights: z
        .array(z.strictObject({ voiceId: voice, weight: z.int().min(1).max(100) }))
        .min(1)
        .max(4),
    }),
  }),
]);
export const minimax = [
  'speech-2.8-hd',
  'speech-2.8-turbo',
  'speech-2.6-hd',
  'speech-2.6-turbo',
  'speech-02-hd',
  'speech-02-turbo',
  'speech-01-hd',
  'speech-01-turbo',
].map((id) =>
  definition(id, schema, (input) => async (io) => {
    const p = input.providerOptions;
    const raw = await postJson(io, 'https://api.minimax.cn/v1/t2a_v2', {
      model: id,
      text: input.text,
      stream: false,
      output_format: 'hex',
      language_boost: input.options?.language && languages[input.options.language],
      voice_setting: {
        voice_id: 'voiceId' in input ? input.voiceId : '',
        speed: input.options?.speed,
        vol: p?.volume,
        pitch: p?.pitch,
      },
      timbre_weights:
        p && 'timbreWeights' in p ? p.timbreWeights.map((w) => ({ voice_id: w.voiceId, weight: w.weight })) : undefined,
      audio_setting: { format: 'mp3', bitrate: p?.bitrate, sample_rate: input.options?.sampleRateHz },
    });
    const result = JSON.parse(raw.toString());
    if (result.base_resp?.status_code !== 0) throw new Error('MiniMax synthesis failed');
    const audio = result.data?.audio;
    if (typeof audio !== 'string' || !audio.length || audio.length % 2 || /[^0-9a-f]/i.test(audio))
      return invalidOutput();
    return checkedMedia(Buffer.from(audio, 'hex'), 'audio/mpeg');
  }),
);
