import { PiRequest } from './request.js';
export { providerErrorCode } from './request.js';
import { builtinModels } from '@earendil-works/pi-ai/providers/all';
import { isModelType, getSupportedThinkingLevels } from '@earendil-works/pi-ai/models';
import type {
  AnyModel, Api, AssistantMessageEvent, Context, Message, Model, SimpleStreamOptions, ToolCall,
} from '@earendil-works/pi-ai';
import { AppError } from '../../../../platform/errors.js';
import type {
  ModelClient, ModelEvent, ModelInfo, ModelMessage, ModelOptions,
  ModelThinkingLevel, ModelThinkingLevelMap, ProviderInfo,
} from '../../client.js';
import { modelTaskTags, type ModelTaskTag } from '../../../../shared/model-task-tags.js';
import type { ModelCatalog } from '../../catalog.js';

type SdkModel = Model<Api>;
const thinkingLevelNames: readonly ModelThinkingLevel[] = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];

/** Adapter-local SDK seam for finite iterator tests. Application callers use ModelClient. */
export type PiSdk = {
  getProviders(): readonly { id: string; name: string }[];
  getAllModels(provider?: string): readonly AnyModel[];
  getModel(provider: string, id: string): SdkModel | undefined;
  streamSimple(model: SdkModel, context: Context, options: SimpleStreamOptions): AsyncIterable<AssistantMessageEvent>;
};

function supportsMidConversationSystemMessages(model: SdkModel): boolean {
  return model.api === 'openai-completions'
    && (model as Model<'openai-completions'>).compat?.supportsMidConvoSystemMessages === true;
}

/** Pi 1.5.0 omits this catalog flag only on the verified DeepSeek V4.1 Flash endpoint. */
function adaptModel(model: SdkModel): SdkModel {
  let deepSeekFlash = false;
  try {
    deepSeekFlash = model.api === 'openai-completions' && model.provider === 'deepseek'
      && model.id === 'deepseek-flash' && /V4\.1/.test(model.name)
      && new URL(model.baseUrl).hostname === 'api.deepseek.com';
  } catch { /* An invalid endpoint cannot receive a compatibility exception. */ }
  return deepSeekFlash ? { ...model, compat: { ...model.compat, supportsMidConvoSystemMessages: true } } : model;
}

function modelInfo(model: SdkModel): ModelInfo {
  const ordered = supportsMidConversationSystemMessages(model);
  const thinkingLevelMap: ModelThinkingLevelMap | null = model.thinkingLevelMap === undefined ? null
    : Object.fromEntries(thinkingLevelNames.flatMap(level => {
      const value = model.thinkingLevelMap?.[level];
      return value === undefined ? [] : [[level, value]];
    }));
  return {
    providerId: model.provider, modelId: model.id, name: model.name,
    contextWindow: model.contextWindow, maxTokens: model.maxTokens, api: model.api, input: [...model.input],
    reasoning: model.reasoning, thinkingLevels: [...getSupportedThinkingLevels(model)], thinkingLevelMap,
    promptCache: model.promptCache === undefined ? null
      : { short: model.promptCache.short ?? null, long: model.promptCache.long ?? null },
    supportsMidConversationSystemMessages: ordered,
  };
}

function sdkContext(model: SdkModel, messages: readonly ModelMessage[]): Context {
  return {
    messages: messages.map((message): Message => {
      const timestamp = message.timestamp ?? 0;
      if (message.role === 'tool') return {
        role: 'toolResult', toolCallId: message.tool_call_id, toolName: message.name,
        content: [{ type: 'text', text: message.content }], isError: message.is_error ?? false, timestamp,
      };
      if (message.role !== 'assistant') return { role: message.role, content: message.content, timestamp };
      const tools: ToolCall[] = (message.tool_calls ?? []).map(call => {
        let args: unknown;
        try { args = JSON.parse(call.function.arguments); } catch { throw new AppError('MODEL_OUTPUT_INVALID'); }
        if (!args || typeof args !== 'object' || Array.isArray(args) || !call.id || !call.function.name) {
          throw new AppError('MODEL_OUTPUT_INVALID');
        }
        return { type: 'toolCall', id: call.id, name: call.function.name, arguments: args as ToolCall['arguments'] };
      });
      return {
        role: 'assistant',
        content: [
          ...(message.reasoning_content ? [{ type: 'thinking' as const, thinking: message.reasoning_content }] : []),
          ...(message.content ? [{ type: 'text' as const, text: message.content }] : []),
          ...tools,
        ],
        api: model.api, provider: model.provider, model: model.id, timestamp, stopReason: tools.length ? 'toolUse' : 'stop',
        usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
      };
    }),
  };
}

export class PiClient implements ModelClient, ModelCatalog {
  constructor(private readonly sdk: PiSdk = builtinModels()) {}

  private sdkModel(providerId: string, modelId: string): SdkModel {
    const model = this.sdk.getModel(providerId, modelId);
    if (!model) throw new AppError('MODEL_NOT_FOUND');
    return adaptModel(model);
  }

  listProviders(): ProviderInfo[] {
    return this.sdk.getProviders().map(provider => {
      const models = new Map<string, ProviderInfo['models'][number]>();
      for (const entry of this.sdk.getAllModels(provider.id)) {
        if (isModelType(entry, 'chat')) models.set(entry.id, modelInfo(adaptModel(entry)));
        else if (!models.has(entry.id)) models.set(entry.id, {
          providerId: provider.id, modelId: entry.id, name: entry.name, api: entry.api, input: [...entry.input],
        });
      }
      return { providerId: provider.id, name: provider.name, models: [...models.values()] };
    }).filter(provider => provider.models.length > 0);
  }

  resolveTaskTags(providerId: string, modelId: string): ModelTaskTag[] | null {
    const entries = this.sdk.getAllModels(providerId).filter(entry => entry.id === modelId);
    if (!entries.length) return null;
    const tags = new Set<ModelTaskTag>();
    for (const entry of entries) {
      if (!entry.input.includes('text')) continue;
      const acceptsImages = entry.input.includes('image');
      if (isModelType(entry, 'chat')) {
        tags.add('text-generation');
        if (acceptsImages) tags.add('image-text-to-text');
      } else if (isModelType(entry, 'image') && entry.output.includes('image')) {
        if (acceptsImages) tags.add('image-text-to-image');
        // pi-ai 1.5.0 README, "Basic Image Generation", documents a text-only request on this route.
        const documentedTextOnly = entry.provider === 'openrouter' && entry.api === 'openrouter-images'
          && entry.id === 'google/gemini-2.5-flash-image';
        if (!acceptsImages || documentedTextOnly) tags.add('text-to-image');
      }
    }
    return modelTaskTags.filter(tag => tags.has(tag));
  }

  resolve(providerId: string, modelId: string): ModelInfo {
    return modelInfo(this.sdkModel(providerId, modelId));
  }

  assertMessageOrder(model: ModelInfo, messages: readonly ModelMessage[]): void {
    let conversationStarted = false;
    for (const message of messages) {
      if (message.role !== 'system') conversationStarted = true;
      else if (conversationStarted && !model.supportsMidConversationSystemMessages) {
        throw new AppError('MODEL_CAPABILITY_UNSUPPORTED');
      }
    }
  }

  prepareRequest(model: ModelInfo, messages: readonly ModelMessage[], options: ModelOptions): PiRequest {
    if (!options.apiKey?.trim()) throw new AppError('CREDENTIAL_NOT_CONFIGURED');
    const selected = this.sdkModel(model.providerId, model.modelId);
    this.assertMessageOrder(modelInfo(selected), messages);
    return new PiRequest(selected, sdkContext(selected, messages), options);
  }

  /** One SDK request. Cancellation releases the consumer even if the provider ignores its signal. */
  async *stream(model: ModelInfo, messages: readonly ModelMessage[], options: ModelOptions): AsyncGenerator<ModelEvent> {
    const request = this.prepareRequest(model, messages, options);
    let attempted = false, announced = false;
    let iterator: AsyncIterator<AssistantMessageEvent> | undefined;
    const marker = Symbol('aborted');
    let cancel!: () => void;
    const aborted = new Promise<typeof marker>(resolve => { cancel = () => resolve(marker); });
    options.signal.addEventListener('abort', cancel, { once: true });
    if (options.signal.aborted) cancel();
    try {
      if (options.signal.aborted) throw new AppError('RUN_STOPPED');
      attempted = true;
      iterator = this.sdk.streamSimple(request.model, request.context, request.streamOptions)[Symbol.asyncIterator]();
      announced = true;
      yield { type: 'request_started' };

      while (true) {
        if (options.signal.aborted) throw new AppError('RUN_STOPPED');
        const next = await Promise.race([iterator.next(), aborted]);
        if (next === marker || options.signal.aborted) throw new AppError('RUN_STOPPED');
        if (next.done) {
          yield request.incomplete();
          return;
        }
        const output = request.accept(next.value);
        if (output) {
          yield output;
          if (output.type === 'error' || output.type === 'done') return;
        }
      }
    } catch (error) {
      if (attempted && !announced) yield { type: 'request_started' };
      yield request.failure(error, attempted);
    } finally {
      request.close();
      options.signal.removeEventListener('abort', cancel);
      // An uncooperative return() must not delay releasing the run.
      if (iterator?.return) {
        try { void Promise.resolve(iterator.return()).catch(() => {}); } catch { /* Best-effort cleanup. */ }
      }
    }
  }
}
