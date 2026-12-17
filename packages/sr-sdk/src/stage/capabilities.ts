import type { AgentRequest, AgentControls, AgentContext, RunControls, RunResult, RunDataKey, RunDataRow, TextResult } from '../agent-contract.ts';
import type {TtsControls,TtsDescription,TtsInput,TtsResult} from '../tts-contract.ts';
import type {ImageInput, ImageControls, ImageResult} from '../image-contract.ts';
import type {Command, ReadOptions, Run, Value} from '../stage-contract.ts';

export type ModelTask = 'text-generation' | 'image-text-to-text' | 'text-to-image' | 'image-text-to-image' | 'text-to-speech';
export type ModelConnection = {
  id: string; name: string; providerId: string; modelId: string; taskTags: string[];
};
export type ModelConnectionPage = {items: ModelConnection[]; hasMore: boolean; nextCursor: string | null};

export interface SRCapabilities {
  agent: { execute(request: AgentRequest, controls?: AgentControls): Promise<TextResult> };
  thread: {
    getContext(options?: ReadOptions): Promise<AgentContext>;
    run(request: Omit<AgentRequest, 'context'>, controls?: RunControls): Promise<RunResult>;
  };
  runs: {
    start(request: AgentRequest, controls?: RunControls): Promise<RunResult>;
    get(runId: string, options?: ReadOptions): Promise<Run & {text: string}>;
    stop(runId: string, options?: ReadOptions): Promise<void>;
  };
  runData: {
    get(key: RunDataKey, options?: ReadOptions): Promise<RunDataRow | null>;
    set(input: RunDataKey & {value: Value; version?: number}, options?: ReadOptions): Promise<RunDataRow>;
    delete(input: RunDataKey & {version?: number}, options?: ReadOptions): Promise<{deleted: boolean}>;
  };
  tts(request: TtsInput, controls?: TtsControls): Promise<TtsResult>;
  generateImages(input: ImageInput, controls?: ImageControls): Promise<ImageResult>;
  models: {
    describe(query: {modelConfigId: string; operation: 'tts'; signal?: AbortSignal}): Promise<TtsDescription>;
    list(query?: {task?: ModelTask; limit?: number; cursor?: string; signal?: AbortSignal}): Promise<ModelConnectionPage>;
  };
}

export function createCapabilities(read: Command, scope?: string, invocation?: {signal:AbortSignal},
  componentLifetime?: () => AbortSignal): SRCapabilities {
  function call<T>(method: string, request: object, {signal, timeoutMs, onAccepted, onEvent}: RunControls = {}) {
    if (!scope) return Promise.reject(Error('API_NOT_ALLOWED'));
    const lifetime = invocation?.signal ?? componentLifetime?.();
    const active = lifetime && signal ? AbortSignal.any([lifetime, signal]) : lifetime ?? signal;
    active?.throwIfAborted();
    return read<T>(method, {scope, request, timeoutMs}, active, onAccepted, onEvent);
  }
  return {
    agent: { execute: (request, controls) => call('agent.execute', request, controls) },
    thread: {
      getContext: options => call('thread.getContext', {}, options),
      run: (request, controls) => call('thread.run', request, controls),
    },
    runs: {
      start: (request, controls) => call('runs.start', request, controls),
      get: (runId, options) => call('runs.read', {runId}, options),
      stop: (runId, options) => call('runs.stop', {runId}, options),
    },
    runData: {
      get: (key, options) => call('runData.get', key, options),
      set: (input, options) => call('runData.set', input, options),
      delete: (input, options) => call('runData.delete', input, options),
    },
    tts(request, controls = {}) {
      return call<TtsResult>('capabilities.tts', request, controls);
    },
    generateImages(request, controls = {}) {
      return call<ImageResult>('capabilities.generateImages', request, controls);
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
