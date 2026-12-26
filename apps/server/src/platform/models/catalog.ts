import { speech,images } from './providers/catalog.js';

import { getSupportedThinkingLevels, isModelType } from '@earendil-works/pi-ai/models';
import type { Api, Model, Models } from '@earendil-works/pi-ai';
import { AppError } from './errors.js';
import { modelTaskTags, type ModelTaskTag } from './tags.js';

export type ChatModel = Model<Api>;
export type ModelThinkingLevel = 'off' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';
export type ModelThinkingLevelMap = Partial<Record<ModelThinkingLevel, string | null>>;

export type ModelInfo = {
  providerId: string; modelId: string; name: string; contextWindow: number; maxTokens: number;
  api: string; input: ('text' | 'image')[]; reasoning: boolean;
  thinkingLevels: ModelThinkingLevel[];
  thinkingLevelMap: ModelThinkingLevelMap | null;
  /** Catalog estimates in seconds; not the selected request cache policy. */
  promptCache: { short: number | null; long: number | null } | null;
  supportsMidConversationSystemMessages: boolean;
};
type CatalogIdentity = Pick<ModelInfo, 'providerId' | 'modelId' | 'name' | 'api' | 'input'>;
type CatalogModelInfo = CatalogIdentity & Partial<Omit<ModelInfo, keyof CatalogIdentity>> & { taskTags?: ModelTaskTag[] };
export type ProviderInfo = { providerId: string; name: string; models: CatalogModelInfo[] };

const thinkingLevelNames: readonly ModelThinkingLevel[] = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];

export function supportsMidConversationSystemMessages(model: ChatModel): boolean {
  return model.api === 'openai-completions'
    && (model as Model<'openai-completions'>).compat?.supportsMidConvoSystemMessages === true;
}

/** Pi 1.5.0 omits this catalog flag only on the verified DeepSeek V4.1 Flash endpoint. */
function adaptModel(model: ChatModel): ChatModel {
  let deepSeekFlash = false;
  try {
    deepSeekFlash = model.api === 'openai-completions' && model.provider === 'deepseek'
      && model.id === 'deepseek-flash' && /V4\.1/.test(model.name)
      && new URL(model.baseUrl).hostname === 'api.deepseek.com';
  } catch { /* An invalid endpoint cannot receive a compatibility exception. */ }
  return deepSeekFlash ? { ...model, compat: { ...model.compat, supportsMidConvoSystemMessages: true } } : model;
}

function modelInfo(model: ChatModel): ModelInfo {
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

export type ModelThinkingReader = Pick<ModelCatalog, 'thinkingLevels'>;

export class ModelCatalog {
  constructor(private readonly sdk: Pick<Models, 'getProviders' | 'getAllModels' | 'getModel'>) {}

  thinkingLevels(providerId: string, modelId: string): readonly ModelThinkingLevel[] {
    const model = this.sdk.getModel(providerId, modelId);
    return model ? getSupportedThinkingLevels(adaptModel(model)) : [];
  }

  requireChat(providerId: string, modelId: string): ChatModel {
    const model = this.sdk.getModel(providerId, modelId);
    if (!model) throw new AppError('MODEL_NOT_FOUND');
    return adaptModel(model);
  }

  listProviders(): ProviderInfo[] {
    const result = new Map<string, ProviderInfo>();

    for (const provider of this.sdk.getProviders()) {
      const groups = new Map<string, ReturnType<Models['getAllModels']>[number][]>();
      for (const entry of this.sdk.getAllModels(provider.id)) {
        const group = groups.get(entry.id) ?? [];
        group.push(entry);
        groups.set(entry.id, group);
      }
      const models: ProviderInfo['models'] = [];
      for (const [id, entries] of groups) {
        const chat = entries.find(entry => isModelType(entry, 'chat'));
        const first = entries[0]!;
        const info = chat ? modelInfo(adaptModel(chat)) : {
          providerId:provider.id, modelId:id, name:first.name, api:first.api, input:[...first.input],
        };
        models.push({...info, taskTags:this.tags(provider.id, id, entries)});
      }
      result.set(provider.id, {providerId:provider.id, name:provider.name, models});
    }
    for(const image of images) {
      const group=result.get(image.providerId)??{providerId:image.providerId,name:image.provider,models:[]};
      if(!group.models.some(m=>m.modelId===image.id)) group.models.push({providerId:image.providerId,modelId:image.id,name:image.name,
        api:image.providerId+'-images',input:image.acceptsImages?['text','image']:['text'],taskTags:this.tags(image.providerId,image.id,[])});
      result.set(image.providerId,group);
    }
    for (const provider of speech) {
      const group = result.get(provider.id) ?? {providerId:provider.id, name:provider.name, models:[]};
      for (const model of provider.models) {
        if (!group.models.some(m => m.modelId === model.id))
          group.models.push({providerId:provider.id, modelId:model.id, name:model.id, api:'tts', input:['text'], taskTags:['text-to-speech']});
      }
      result.set(provider.id, group);
    }
    return [...result.values()].filter(group => group.models.length);
  }

  resolveTaskTags(providerId: string, modelId: string): ModelTaskTag[] | null {
    const entries = this.sdk.getAllModels(providerId).filter(entry => entry.id === modelId);
    const tags=this.tags(providerId, modelId, entries);
    return tags.length?tags:null;
  }

  private tags(providerId: string, modelId: string, entries: ReturnType<Models['getAllModels']>): ModelTaskTag[] {
    const tags = new Set<ModelTaskTag>();
    const image=images.find(m=>m.providerId===providerId&&m.id===modelId);
    if(image?.acceptsImages) tags.add('image-text-to-image');
    if(image?.supportsTextToImage) tags.add('text-to-image');
    if (speech.some(p=>p.id===providerId && p.models.some(m=>m.id===modelId))) tags.add('text-to-speech');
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
}
