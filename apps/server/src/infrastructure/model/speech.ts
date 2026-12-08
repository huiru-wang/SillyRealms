import { z } from 'zod';
import { AppError } from '../../platform/errors.js';
import type { ProviderDeclaration } from './catalog.js';

export const maxAudioBytes = 32 * 1024 * 1024;
export const speechInput = z.union([z.string(), z.strictObject({kind: z.string(), value: z.json()})]);
export const speechOption = z.strictObject({
  mode: z.enum(['sync', 'stream']).optional(),
  voiceId: z.string().trim().min(1).optional(),
  language: z.string().min(1).optional(),
  speed: z.number().positive().optional(),
  output: z.strictObject({
    format: z.string().min(1).optional(), sampleRateHz: z.number().int().positive().optional(),
    channels: z.number().int().positive().optional(), bitrateBps: z.number().int().positive().optional(),
  }).optional(),
  extensions: z.record(z.string(), z.json()).optional(),
});
export type SpeechInput = z.infer<typeof speechInput>;
export type SpeechOption = z.infer<typeof speechOption>;
export type Mode = 'sync' | 'stream';
export type SpeechControl = { signal?: AbortSignal; onEvent?: (event: { type: string; data: z.core.util.JSONType }) => void };
export type AudioFormat = NonNullable<SpeechOption['output']> & { format: string; mimeType: string; sampleFormat?: string };
export type SpeechResult = { sourceMode: Mode; format: AudioFormat } & (
  | { mode: 'sync'; audio: Uint8Array<ArrayBuffer> }
  | { mode: 'stream'; audio: AsyncIterable<Uint8Array> }
);
export type SpeechSpec = {
  outputs: Partial<Record<Mode, AudioFormat[]>>;
  inputKinds: string[];
  maxCharacters: number;
  parameters: Record<string, unknown>;
  probe: SpeechOption;
  probeText?: string;
  probeInput?: 'voiceId' | 'referenceAudio';
};
export type ProbeInput = {voiceId?: string; referenceAudio?: string};
export type SpeechExecution = { format: AudioFormat; mode: Mode; key: string; signal: AbortSignal; onEvent?: SpeechControl['onEvent'] };
export type SpeechModel = {
  providerId: string; modelId: string; api: string; spec: SpeechSpec;
  probeOptions?: (value: string) => SpeechOption;
  configure(input: SpeechInput, option: SpeechOption): (request: SpeechExecution) => AsyncIterable<Uint8Array>;
};
export function speechRegistry(groups: {name: string; models: SpeechModel[]}[]) {
  const models = new Map<string, SpeechModel>();
  const declarations = groups.map(({name, models: entries}): ProviderDeclaration => ({
    providerId: entries[0]!.providerId, name,
    models: entries.map(entry => {
      const key = JSON.stringify([entry.providerId, entry.modelId]);
      if (models.has(key)) throw Error('Duplicate TTS model ' + key);
      models.set(key, entry);
      return {modelId: entry.modelId, name: entry.modelId, api: entry.api, input: ['text'], tts: entry.spec, taskTags: ['text-to-speech']};
    }),
  }));
  const resolve = (provider: string, id: string) => models.get(JSON.stringify([provider, id]));
  return { declarations, resolve, probe(provider: string, id: string, input: ProbeInput) {
    const model = resolve(provider, id);
    if (!model) return undefined;
    const field = model.spec.probeInput;
    if (Object.keys(input).some(key => key !== field)) throw new AppError('INVALID_REQUEST');
    const value = field && input[field];
    if (field && !value) throw new AppError('INVALID_REQUEST', field + ' required');
    const supplied = value && model.probeOptions ? model.probeOptions(value) : {};
    return {text: model.spec.probeText ?? '欢迎来到 SillyRealms。', option: {...model.spec.probe, ...supplied}};
  }};
}

export function selectOutput(spec: SpeechSpec, option: SpeechOption) {
  const requested = option.mode ?? 'sync';
  const alternative = requested === 'sync' ? 'stream' : 'sync';
  const output = Object.entries(option.output ?? {});
  for (const mode of [requested, alternative] as const) {
    const format = spec.outputs[mode]?.find(item => output.every(([key, value]) => item[key as keyof AudioFormat] === value));
    if (format) return {format: {...format}, mode};
  }
  throw new AppError('INVALID_REQUEST', 'option.output 不支持该编码或参数组合');
}
