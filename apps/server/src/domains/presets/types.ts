import type { z } from 'zod';
import type { presetValueSchema } from './schema.js';

export type PresetValue = z.output<typeof presetValueSchema>;
export type CreatePresetInput = z.input<typeof presetValueSchema> & { id?: string };
export type UpdatePresetInput = Partial<Omit<CreatePresetInput, 'id'> & { apiModelConfigId: string | null }>;
export type PresetListOptions = { type?: 'narrative' | 'reply_assist'; limit?: number; offset?: number };
export type Preset = PresetValue & {
  id: string;
  revision: number;
  createdAt: number;
  updatedAt: number;
};
export type PresetSummary = Omit<Preset, 'config'> & { apiModelConfigName: string | null };
export type PresetPage = { items: PresetSummary[]; hasMore: boolean };
