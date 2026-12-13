import { z } from 'zod';
import { AppError } from '../../../../platform/errors.js';
import { checkReference, checkedMedia, decode64, postJson } from '../media.js';
import { definition, text, type Synthesize } from './definition.js';

const style = z.string().trim().min(1).max(4096).regex(/\S/);
const voices = ['冰糖', '茉莉', '苏打', '白桦', 'Mia', 'Chloe', 'Milo', 'Dean', 'mimo_default'] as const;
function speech(model: string, content: string, style?: string, voice?: string): Synthesize {
  const messages: { role: string; content: string }[] = [];
  if (style) messages.push({ role: 'user', content: style });
  messages.push({ role: 'assistant', content });
  return async (io) => {
    const raw = await postJson(io, 'https://api.xiaomimimo.com/v1/chat/completions', {
      model,
      messages,
      stream: false,
      audio: { format: 'wav', voice },
    });
    return checkedMedia(decode64(JSON.parse(raw.toString()).choices?.[0]?.message?.audio?.data), 'audio/wav');
  };
}
const base = 'mimo-v2.5-tts';
const options = z.strictObject({ outputMimeType: z.literal('audio/wav').optional() }).optional();
export const xiaomi = [
  definition(
    base,
    z.strictObject({
      text: text(),
      options,
      voiceId: z.enum(voices).optional(),
      providerOptions: z.strictObject({ style: style.optional() }).optional(),
    }),
    (input) => speech(base, input.text, input.providerOptions?.style, input.voiceId),
  ),
  definition(
    base + '-voicedesign',
    z.strictObject({ text: text(), options, providerOptions: z.strictObject({ style }) }),
    (input) => speech(base + '-voicedesign', input.text, input.providerOptions.style),
  ),
  definition(
    base + '-voiceclone',
    z.strictObject({
      text: text(),
      options,
      providerOptions: z.strictObject({ style: style.optional(), referenceAudio: z.string().startsWith('sr-asset://') }),
    }),
    async (input, { resolveRef, signal }) => {
      if (!resolveRef) throw new AppError('INVALID_REQUEST', '需要参考音频读取器');
      const media = await resolveRef(input.providerOptions.referenceAudio, signal);
      checkReference(media, ['audio/wav', 'audio/mpeg'], 10 * 1024 * 1024);
      return speech(
        base + '-voiceclone',
        input.text,
        input.providerOptions.style,
        'data:' + media.mimeType + ';base64,' + Buffer.from(media.bytes).toString('base64'),
      );
    },
    '2',
  ),
];
