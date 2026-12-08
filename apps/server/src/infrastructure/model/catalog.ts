import { modelTaskTags, type ModelTaskTag } from '../../shared/model-task-tags.js';
import type { ProviderInfo } from './client.js';

export interface ModelCatalog {
  listProviders(): ProviderInfo[];
  resolveTaskTags(providerId: string, modelId: string): ModelTaskTag[] | null;
}

export type ProviderDeclaration = Pick<ProviderInfo, 'providerId' | 'name'> & {
  models: Array<Omit<ProviderInfo['models'][number], 'providerId'> & { taskTags: ModelTaskTag[] }>;
};

/** Append bundled metadata to Pi's safe projection. Keep task tags private to configuration writes. */
export function createModelCatalog(base: ModelCatalog, declarations: readonly ProviderDeclaration[]): ModelCatalog {
  const groups = new Map(base.listProviders().map(group => [group.providerId, { ...group, models: [...group.models] }]));
  const declaredTags = new Map<string, Map<string, ModelTaskTag[]>>();

  for (const { providerId, name, models } of declarations) {
    const group = groups.get(providerId) ?? { providerId, name, models: [] };
    const tagsById = declaredTags.get(providerId) ?? new Map<string, ModelTaskTag[]>();
    for (const { taskTags, ...model } of models) {
      if (group.models.some(existing => existing.modelId === model.modelId)) {
        const previous = tagsById.has(model.modelId) ? 'bundled declaration' : 'Pi';
        throw new Error(`Duplicate model ${providerId}/${model.modelId} in ${previous} and bundled declaration`);
      }
      group.models.push({ ...model, providerId });
      tagsById.set(model.modelId, modelTaskTags.filter(tag => taskTags.includes(tag)));
    }
    groups.set(providerId, group);
    declaredTags.set(providerId, tagsById);
  }

  return {
    listProviders: () => structuredClone([...groups.values()]),
    resolveTaskTags(providerId, modelId) {
      const tags = declaredTags.get(providerId)?.get(modelId);
      return tags ? [...tags] : base.resolveTaskTags(providerId, modelId);
    },
  };
}
