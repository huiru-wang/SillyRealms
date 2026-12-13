import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { checkedMedia, decode64, invalidOutput, postJson } from '../media.js';
import { definition, speed, text, voice } from './definition.js';

export const doubao = [
  'seed-tts-2.0',
  'seed-tts-1.0',
  'seed-tts-1.0-concurr',
  'seed-icl-2.0',
  'seed-icl-1.0',
  'seed-icl-1.0-concurr',
].map((id) => {
  const classic = id.includes('1.0');
  const controls = z.strictObject({ loudnessRate: z.int().min(-50).max(100).optional() });
  const schema = z.strictObject({
    text: text(),
    voiceId: voice,
    textFormat: (classic ? z.enum(['plain', 'ssml']) : z.literal('plain')).optional(),
    options: z
      .strictObject({
        speed: speed.optional(),
        outputMimeType: z.literal('audio/mpeg').optional(),
        sampleRateHz: z.literal(24000).optional(),
      })
      .optional(),
    providerOptions: (classic ? controls.extend({ timestamps: z.boolean().optional() }) : controls).optional(),
  });
  return definition(id, schema, (input) => async (io) => {
    const settings = input.providerOptions;
    const raw = await postJson(
      io,
      'https://openspeech.bytedance.com/api/v3/tts/unidirectional/sse',
      {
        user: { uid: 'worldstory' },
        req_params: {
          [input.textFormat === 'ssml' ? 'ssml' : 'text']: input.text,
          speaker: input.voiceId,
          audio_params: {
            format: 'mp3',
            sample_rate: 24000,
            speech_rate: input.options?.speed === undefined ? undefined : Math.round((input.options.speed - 1) * 100),
            loudness_rate: settings?.loudnessRate,
            enable_timestamp: settings && 'timestamps' in settings ? settings.timestamps : undefined,
          },
        },
      },
      { 'X-Api-Key': io.apiKey, 'X-Api-Resource-Id': id, 'X-Api-Request-Id': randomUUID() },
    );
    const chunks: Buffer[] = [];
    let finished = false;
    for (const frame of raw.toString().split(/\r?\n\r?\n/)) {
      const data = frame
        .split(/\r?\n/)
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trimStart())
        .join('\n');
      if (!data) continue;
      const packet = JSON.parse(data);
      if (packet.code === 20000000) {
        finished = true;
        break;
      }
      if (packet.code !== 0) throw new Error('Doubao synthesis failed');
      if (packet.data) chunks.push(decode64(packet.data));
    }
    if (!finished) return invalidOutput();
    return checkedMedia(Buffer.concat(chunks), 'audio/mpeg');
  });
});
