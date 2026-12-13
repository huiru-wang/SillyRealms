import { z } from 'zod';
import { checkedMedia, postJson } from '../media.js';
import { definition, speed, text, voice } from './definition.js';

const schema = z.strictObject({
  text: text(),
  voiceId: voice,
  options: z
    .strictObject({
      speed: speed.optional(),
      outputMimeType: z.literal('audio/mpeg').optional(),
      sampleRateHz: z.union([z.literal(32000), z.literal(44100)]).optional(),
    })
    .optional(),
  providerOptions: z
    .strictObject({
      temperature: z.number().min(0).max(1).optional(),
      topP: z.number().min(0).max(1).optional(),
      mp3Bitrate: z.union([z.literal(64), z.literal(128), z.literal(192)]).optional(),
    })
    .optional(),
});
export const fish = ['s3-pro', 's3-pro-free', 's2.1-pro', 's2.1-pro-free', 's2-pro', 's1', 'drama-3'].map((id) =>
  definition(id, schema, (input) => async (io) => {
    const audio = await postJson(
      io,
      'https://api.fish.audio/v1/tts',
      {
        text: input.text,
        reference_id: input.voiceId,
        format: 'mp3',
        sample_rate: input.options?.sampleRateHz,
        prosody: input.options?.speed === undefined ? undefined : { speed: input.options.speed },
        temperature: input.providerOptions?.temperature,
        top_p: input.providerOptions?.topP,
        mp3_bitrate: input.providerOptions?.mp3Bitrate,
      },
      { authorization: 'Bearer ' + io.apiKey, model: id },
    );
    return checkedMedia(audio, 'audio/mpeg');
  }),
);
