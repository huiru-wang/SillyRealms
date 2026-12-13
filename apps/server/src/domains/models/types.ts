import type { ModelTaskTag } from '../../shared/model-task-tags.js';

export type ModelValue = {
  name: string;
  providerId: string;
  modelId: string;
  useProxy: boolean;
  credentialRef: string;
  taskTags: ModelTaskTag[];
};
export type CreateModelInput = Omit<ModelValue, 'taskTags' | 'useProxy'> & { useProxy?: boolean; id?: string; taskTags?: ModelTaskTag[] };
export type UpdateModelInput = Partial<ModelValue>;
export type ModelListOptions = { limit?: number; offset?: number; task?: ModelTaskTag };
export type ModelConfig = ModelValue & {
  id: string;
  createdAt: number;
  updatedAt: number;
};
export type ModelPage = { items: ModelConfig[]; hasMore: boolean };
