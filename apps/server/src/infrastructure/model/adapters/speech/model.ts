import { z } from 'zod';
import { AppError } from '../../../../platform/errors.js';
import type { AudioFormat, SpeechExecution, SpeechModel, SpeechSpec } from '../../speech.js';

export const voice = z.string().trim().min(1).max(256);
export const mp3 = (sampleRateHz: number, bitrateBps?: number): AudioFormat => ({
  format: 'mp3', mimeType: 'audio/mpeg', sampleRateHz, channels: 1, ...(bitrateBps ? {bitrateBps} : {}),
});
export const wav: AudioFormat = {format: 'wav', mimeType: 'audio/wav', sampleRateHz: 24000, channels: 1};
export const pcm: AudioFormat = {format: 'pcm_s16le', mimeType: 'application/octet-stream', sampleRateHz: 24000, channels: 1, sampleFormat: 's16le'};
export const bearer = (key: string) => ({Authorization: 'Bearer ' + key});

export function model<S extends z.ZodObject>(providerId: string, modelId: string, api: string,
  spec: Omit<SpeechSpec, 'inputKinds' | 'parameters'> & {inputKinds?: string[]}, parameters: S,
  generate: (request: SpeechExecution & {text: string; inputKind: string; params: z.output<S>}) => AsyncIterable<Uint8Array>,
): SpeechModel {
  return {probeOptions: spec.probeInput === 'voiceId' ? voiceId => ({voiceId}) : undefined, providerId, modelId, api, spec: {inputKinds: ['text'], ...spec, parameters: z.toJSONSchema(parameters)},
    configure(input, option) {
      const inputKind = typeof input === 'string' ? 'text' : input.kind;
      if (!(spec.inputKinds ?? ['text']).includes(inputKind)) throw new AppError('INVALID_REQUEST', 'input.kind');
      const text = typeof input === 'string' ? input : input.value;
      if (typeof text !== 'string' || !text.trim() || [...text].length > spec.maxCharacters) {
        throw new AppError('INVALID_REQUEST', 'input 需要非空文本，最多 ' + spec.maxCharacters + ' 个字符');
      }
      const fields = {...option};
      delete fields.mode;
      delete fields.output;
      const parsed = parameters.safeParse(fields);
      if (!parsed.success) {
        const issue = parsed.error.issues[0]!;
        throw new AppError('INVALID_REQUEST', ['option', ...issue.path].map(String).join('.') + ': ' + issue.message);
      }
      return request => generate({...request, text, inputKind, params: parsed.data});
    },
  };
}
