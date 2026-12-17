import { validateAgentRequest, type SRAgent, type RunControls } from '../agent-contract.ts';
import type { TtsControls, TtsDescription, TtsInput, TtsResult } from '../tts-contract.ts';
import type { ImageInput, ImageControls, ImageResult } from '../image-contract.ts';
import type { Command } from '../stage-contract.ts';

export type ModelTask =
  | 'text-generation'
  | 'image-text-to-text'
  | 'text-to-image'
  | 'image-text-to-image'
  | 'text-to-speech';
export type ModelConnection = {
  id: string;
  name: string;
  providerId: string;
  modelId: string;
  taskTags: string[];
};
export type ModelConnectionPage = { items: ModelConnection[]; hasMore: boolean; nextCursor: string | null };

export interface SRCapabilities {
  tts(request: TtsInput, controls?: TtsControls): Promise<TtsResult>;
  generateImages(input: ImageInput, controls?: ImageControls): Promise<ImageResult>;
}
export interface SRModels {
  describe(query: { modelConfigId: string; operation: 'tts'; signal?: AbortSignal }): Promise<TtsDescription>;
  list(query?: {
    task?: ModelTask;
    limit?: number;
    cursor?: string;
    signal?: AbortSignal;
  }): Promise<ModelConnectionPage>;
}
export type Bindings = {
  agent: SRAgent;
  capabilities: SRCapabilities;
  models: SRModels;
  command: Command;
  lifetime: () => AbortSignal | undefined;
};

export function createBindings(
  read: Command,
  scope?: string,
  invocation?: { signal: AbortSignal },
  componentLifetime?: () => AbortSignal,
): Bindings {
  const currentSignal = () => invocation?.signal ?? componentLifetime?.();
  const command: Command = (method, input, signal, onAccepted, onEvent) => {
    const lifetime = currentSignal();
    const active = lifetime && signal ? AbortSignal.any([lifetime, signal]) : (lifetime ?? signal);
    if (active?.aborted) return Promise.reject(active.reason);
    return read(method, input, active, onAccepted, onEvent);
  };
  async function call<T>(
    method: string,
    request: object,
    { signal, timeoutMs, onAccepted, onEvent }: RunControls = {},
  ) {
    if (method.startsWith('agent.')) validateAgentRequest(method, request);
    if (!scope && method !== 'agent.run') return Promise.reject(Error('API_NOT_ALLOWED'));
    return command<T>(method, { scope, request, timeoutMs }, signal, onAccepted, onEvent);
  }
  return {
    command,
    lifetime: currentSignal,
    agent: {
      run: (request, controls) => call('agent.run', request, controls),
      execute: (request, controls) => call('agent.execute', request, controls),
      complete: (request, controls) => call('agent.complete', request, controls),
    },
    capabilities: {
      tts(request, controls = {}) {
        return call<TtsResult>('capabilities.tts', request, controls);
      },
      generateImages(request, controls = {}) {
        return call<ImageResult>('capabilities.generateImages', request, controls);
      },
    },
    models: {
      describe: ({ signal, ...params }) => command('models.describe', params, signal),
      list: ({ signal, ...query } = {}) => command('models.list', query, signal),
    },
  };
}
