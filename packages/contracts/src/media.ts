import type {Json} from './stage.js';

export const imageDefaultTimeoutMs = 120_000;
export const imageMaxTimeoutMs = 180_000;
export const imagePromptLimit = 8000;
export const imageReferenceLimit = 16;
export const imageCountLimit = 10;
export const imageGroupLimit = 15;
export const imageLayerLimit = 100;
export const imageFileLimit = 64 * 1024 * 1024;
export const imageBatchLimit = 64 * 1024 * 1024;

export interface ImageOptions {
  size?: {width: number; height: number};
  aspectRatio?: string;
  resolution?: string;
  count?: number;
  seed?: number;
  negativePrompt?: string;
  outputMimeType?: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif' | 'image/svg+xml';
}

export interface ImageInput {
  modelConfigId: string;
  prompt?: string;
  references?: {role: 'source' | 'reference' | 'mask'; assetPath: string}[];
  options?: ImageOptions;
  providerOptions?: Record<string, Json>;
  directory?: string;
}
export interface ImageDetail {
  imageIndex: number;
  kind: 'base' | 'layer' | 'preview' | 'final';
  zIndex?: number;
  name?: string;
  description?: string;
  bounds?: {x:number; y:number; width:number; height:number};
}
export interface ImageResult {
  invocationId: string;
  model: {modelConfigId: string; providerId: string; modelId: string};
  result: {images: string[]; text?: string; details?: ImageDetail[]};
}
export type ImageStopReason = 'cancelled' | 'timeout' | 'server_shutdown' | 'provider_error' |
  'invalid_output' | 'binding_invalid' | 'storage_error' | 'internal_error';
export type ImageStages = {
  created: Record<never, never>;
  persisted: {assets: string[]};
  completed: {result: Omit<ImageResult['result'], 'details'>};
  stopped: {reason: ImageStopReason; code: string};
};
export type ImageEventData<K extends keyof ImageStages> = {
  sessionId: string; invocationId: string; ownerKind: 'world' | 'plugin'; ownerId: string;
  componentId: string; seq: number; timestamp: number;
} & ImageStages[K];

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
