import type { Json } from './state-validation.ts';

export const imageDefaultTimeoutMs = 120_000;
export const imageMaxTimeoutMs = 180_000;
export const imagePromptLimit = 8000;
export const imageCountLimit = 4;
export const imageFileLimit = 10 * 1024 * 1024;
export const imageBatchLimit = 32 * 1024 * 1024;

export interface ImageOptions {
  size?: {width: number; height: number};
  aspectRatio?: string;
  count?: number;
  seed?: number;
  negativePrompt?: string;
  outputMimeType?: 'image/png' | 'image/jpeg' | 'image/webp';
}

export interface ImageInput {
  modelConfigId: string;
  prompt?: string;
  references?: {role: 'source' | 'reference' | 'mask'; assetPath: string}[];
  options?: ImageOptions;
  providerOptions?: Record<string, Json>;
  directory?: string;
}
export type ImageControls = {signal?: AbortSignal; timeoutMs?: number};
export interface ImageResult {
  invocationId: string;
  model: {modelConfigId: string; providerId: string; modelId: string};
  result: {images: string[]; text?: string};
}
export type ImageStopReason = 'cancelled' | 'timeout' | 'server_shutdown' | 'provider_error' |
  'invalid_output' | 'binding_invalid' | 'storage_error' | 'internal_error';
export type ImageStages = {
  created: Record<never, never>;
  persisted: {assets: string[]};
  completed: Pick<ImageResult, 'result'>;
  stopped: {reason: ImageStopReason; code: string};
};
export type ImageEventData<K extends keyof ImageStages> = {
  sessionId: string; invocationId: string; ownerKind: 'world' | 'plugin'; ownerId: string;
  componentId: string; seq: number; timestamp: number;
} & ImageStages[K];
