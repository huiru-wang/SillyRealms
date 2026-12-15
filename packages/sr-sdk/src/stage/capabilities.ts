import type { AgentRequest, AgentControls, TextResult } from '../agent-contract.ts';
import type {TtsControls,TtsDescription,TtsInput,TtsResult} from '../tts-contract.ts';
import type {ImageInput, ImageControls, ImageResult} from '../image-contract.ts';
import type {Command} from '../stage-contract.ts';

export type ModelTask = 'text-generation' | 'image-text-to-text' | 'text-to-image' | 'image-text-to-image' | 'text-to-speech';
export type ModelConnection = {
  id: string; name: string; providerId: string; modelId: string; taskTags: string[];
};
export type ModelConnectionPage = {items: ModelConnection[]; hasMore: boolean; nextCursor: string | null};

export interface SRCapabilities {
  runAgent(request: AgentRequest, controls?: AgentControls): Promise<TextResult>;
  tts(request: TtsInput, controls?: TtsControls): Promise<TtsResult>;
  generateImages(input: ImageInput, controls?: ImageControls): Promise<ImageResult>;
  models: {
    describe(query: {modelConfigId: string; operation: 'tts'; signal?: AbortSignal}): Promise<TtsDescription>;
    list(query?: {task?: ModelTask; limit?: number; cursor?: string; signal?: AbortSignal}): Promise<ModelConnectionPage>;
  };
}

export function createCapabilities(read: Command, scope?: string, invocation?: {commandId:string; commandExecutionId:string; signal:AbortSignal},
  componentLifetime?: () => AbortSignal): SRCapabilities {
  function mediaCall<T>(method: string, request: TtsInput | ImageInput, {signal, timeoutMs}: ImageControls) {
    if (!scope) return Promise.reject(Error('API_NOT_ALLOWED'));
    const lifetime = invocation?.signal ?? componentLifetime?.();
    const active = lifetime && signal ? AbortSignal.any([lifetime, signal]) : lifetime ?? signal;
    return read<T>(method, {scope, request, timeoutMs}, active);
  }
  return {
    runAgent(request: AgentRequest, {signal, timeoutMs}: AgentControls = {}): Promise<TextResult> {
      if (!invocation) return read('capabilities.runAgent', { request, scope, timeoutMs }, signal);
      const {signal: lifetime, ...trace} = invocation;
      lifetime.throwIfAborted();
      return read('capabilities.runAgent', {request, scope, timeoutMs, trace}, signal ? AbortSignal.any([signal, lifetime]) : lifetime);
    },
    tts(request, controls = {}) {
      return mediaCall<TtsResult>('capabilities.tts', request, controls);
    },
    generateImages(request, controls = {}) {
      return mediaCall<ImageResult>('capabilities.generateImages', request, controls);
    },
    models: {
      describe({modelConfigId,operation,signal}:{modelConfigId:string; operation:'tts'; signal?:AbortSignal}) {
        const lifetime = invocation?.signal;
        return read<TtsDescription>('models.describe',{modelConfigId,operation},
          lifetime && signal ? AbortSignal.any([lifetime,signal]) : lifetime ?? signal);
      },
      list({signal, ...query}: {task?: ModelTask; limit?: number; cursor?: string; signal?: AbortSignal} = {}) {
        invocation?.signal.throwIfAborted();
        const lifetime = invocation?.signal;
        return read<ModelConnectionPage>('models.list', query, lifetime && signal ? AbortSignal.any([lifetime,signal]) : lifetime ?? signal);
      },
    },
  };
}
