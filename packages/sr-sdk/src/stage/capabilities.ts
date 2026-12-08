import type {Command} from '../stage-contract.ts';
import {stageSpeech} from './speech.ts';

export type ModelTask = 'text-generation' | 'image-text-to-text' | 'text-to-image' | 'image-text-to-image' | 'text-to-speech';
export type SpeechParameter = {
  type?: string; properties?: Record<string, SpeechParameter>; required?: string[]; description?: string;
  enum?: string[]; minimum?: number; maximum?: number; exclusiveMinimum?: number; items?: SpeechParameter;
};
export type SpeechSpecification = {
  inputKinds: string[]; maxCharacters: number; parameters: SpeechParameter;
  outputs: Partial<Record<'sync' | 'stream', {format: string; sampleRateHz?: number; bitrateBps?: number}[]>>;
  probe: Record<string, unknown>; probeInput?: 'voiceId' | 'referenceAudio';
};
export type ModelConnection = {
  id: string; name: string; providerId: string; modelId: string; taskTags: string[]; tts?: SpeechSpecification;
};
export type ModelConnectionPage = {items: ModelConnection[]; hasMore: boolean; nextCursor: string | null};

export function createCapabilities(read: Command, execute: Command) {
  return {
    models: {
      list({signal, ...query}: {task?: ModelTask; limit?: number; cursor?: string; signal?: AbortSignal} = {}) {
        return read<ModelConnectionPage>('models.list', query, signal);
      },
    },
    tts: stageSpeech(execute),
  };
}
