import type {Json} from './state-validation.ts';

export const ttsTextLimit = 4000;
export const ttsFileLimit = 10 * 1024 * 1024;
export const ttsDefaultTimeoutMs = 60_000;
export const ttsMaxTimeoutMs = 180_000;

export type TtsInput = {
  modelConfigId: string;
  text: string;
  textFormat?: 'plain' | 'ssml';
  voiceId?: string;
  options?: {language?: string; speed?: number; sampleRateHz?: number; outputMimeType?: 'audio/wav' | 'audio/mpeg'};
  providerOptions?: Record<string, Json>;
  directory?: string;
};
export type TtsControls = {signal?: AbortSignal; timeoutMs?: number};
type SelectedModel = {modelConfigId: string; providerId: string; modelId: string};
export type TtsDescription = SelectedModel & {
  operation: 'tts'; schemaVersion: string; requestSchema: Record<string, unknown>;
};
export type TtsResult = {invocationId: string; model: SelectedModel; result: {audio: string}};
export type TtsStopReason = 'cancelled' | 'timeout' | 'server_shutdown' | 'provider_error' | 'invalid_output' |
  'binding_invalid' | 'storage_error' | 'internal_error';
export type TtsStages = {
  created: Record<never, never>;
  persisted: {assets: [string]};
  completed: Pick<TtsResult, 'result'>;
  stopped: {reason: TtsStopReason; code: string};
};
export type TtsEventData<K extends keyof TtsStages> = {
  sessionId: string; invocationId: string; ownerKind: 'world' | 'plugin'; ownerId: string;
  componentId: string; seq: number; timestamp: number;
} & TtsStages[K];
