import type { ModelReader } from '../models/service.js';
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { AppError } from '../../errors.js';
import { builtinPresets } from './default.js';
import { capabilityEnabled } from './postprocess.js';
import { loadInitialData, resourceError } from '../../infrastructure/initial-data/catalog.js';
import { PresetRepository, type StoredPreset } from './repository.js';
import { presetDocumentSchema, type PresetDocument, presetValueSchema } from './schema.js';
import type { CreatePresetInput, Preset, PresetListOptions, PresetPage, PresetSummary, UpdatePresetInput } from './types.js';

export type { CreatePresetInput, Preset, PresetListOptions, PresetPage, PresetSummary, UpdatePresetInput } from './types.js';
export { replyVariableNames, postprocessNodeIds, systemVariableNames } from './schema.js';
export type { NarrativePresetConfig, PresetNode } from './schema.js';
export type { PresetDocument } from './schema.js';
export { capabilityEnabled } from './postprocess.js';
export type PresetReader = Pick<PresetService, 'get' | 'require' | 'list' | 'listPage' | 'getDefault' | 'characterSpritesEnabled'>;

const presetType = z.enum(['narrative', 'reply_assist']);
const patchSchema = z.object({
  type: presetType.optional(), name: z.string().optional(), description: z.string().nullable().optional(),
  config: z.unknown().optional(), apiModelConfigId: z.string().nullable().optional(),
}).strict().refine(value => Object.values(value).some(item => item !== undefined), '预设更新不能为空');
const listSchema = z.object({
  type: presetType.default('narrative'),
  limit: z.number().int().min(1).max(1000).default(100),
  offset: z.number().int().min(0).default(0),
}).strict();

function toPreset(record: StoredPreset): Preset {
  return {
    id: record.id,
    revision: record.revision,
    ...presetValueSchema.parse({
      type: record.type,
      apiModelConfigId: record.api_model_config_id,
      name: record.name,
      description: record.description,
      config: record.config_json,
    }),
    createdAt: record.created_at,
    updatedAt: record.updated_at,
  };
}

export class PresetService {
  readonly #repository: PresetRepository;

  readonly #templates: ReturnType<typeof builtinPresets>;
  readonly #defaultId: string;

  readonly defaultReplyAssistId: string | null;
  constructor(db: DatabaseSync, private readonly models: ModelReader, catalog = loadInitialData()) {
    this.#templates = builtinPresets(catalog);
    this.#defaultId = catalog.defaultPresetId;
    this.defaultReplyAssistId = catalog.defaultReplyAssistPresetId ?? null;
    this.#repository = new PresetRepository(db);
  }

  getDefault(): Extract<CreatePresetInput, { type: 'narrative' }>;
  getDefault(type: Preset['type']): CreatePresetInput;
  getDefault(type: Preset['type'] = 'narrative'): CreatePresetInput {
    const id = type === 'narrative' ? this.#defaultId : this.defaultReplyAssistId;
    const template = id && this.#templates.get(id);
    if (!template) throw new AppError('PRESET_NOT_FOUND');
    if (template.value.type !== type) throw new AppError('PRESET_TYPE_MISMATCH');
    const value = structuredClone(template.value);
    return { ...value, apiModelConfigId: null };
  }

  ensureBuiltins(): string {
    const legacy = this.#repository.firstLegacyPresetId();
    if (legacy) throw new Error('预设 ' + legacy + ' 使用 v1。停服后运行 pnpm preset:upgrade-characters --db <数据库路径> 预检。');
    this.#repository.removeReplyAssistInputLimits();
    for (const [id, { file, value }] of this.#templates) {
      try {
        this.installDocument(value, id);
      } catch (error) {
        throw resourceError('presets/' + file + ' (' + id + ')', error);
      }
    }
    return this.#defaultId;
  }

  importDocument(input: unknown): Preset {
    return this.installDocument(presetDocumentSchema.parse(input));
  }

  private installDocument(value: PresetDocument, builtinId?: string): Preset {
    for (let suffix = 0; ; suffix++) {
      if (builtinId !== undefined) {
        const existing = this.get(builtinId);
        if (existing) return existing;
      }
      const id = builtinId ?? randomUUID();
      const name = suffix === 0 ? value.name : value.name + '(' + suffix + ')';
      if (this.#repository.createIfAvailable(id, { ...value, name })) return this.require(id);
    }
  }

  toDocument(input: CreatePresetInput): PresetDocument {
    return presetDocumentSchema.parse({
      type: input.type, name: input.name, description: input.description, config: input.config,
    });
  }

  get(id: string): Preset | null {
    const value = this.#repository.get(id);
    return value ? toPreset(value) : null;
  }

  characterSpritesEnabled(id: string): boolean {
    const { config } = this.require(id, 'narrative');
    return capabilityEnabled(config, 'characterSprite');
  }

  require<T extends Preset['type']>(id: string, expectedType: T): Extract<Preset, { type: T }>;
  require(id: string): Preset;
  require(id: string, expectedType?: Preset['type']): Preset {
    const value = this.get(id);
    if (!value) throw new AppError('PRESET_NOT_FOUND');
    if (expectedType && value.type !== expectedType) throw new AppError('PRESET_TYPE_MISMATCH');
    return value;
  }

  list(options: PresetListOptions = {}): Preset[] {
    return this.#repository.list(listSchema.parse(options)).map(toPreset);
  }

  listPage(options: PresetListOptions = {}): PresetPage {
    const page = listSchema.parse(options);
    const records = this.#repository.listSummaries({ ...page, limit: page.limit + 1 });
    const visible = records.slice(0, page.limit);
    const modelNames = this.models.namesById(visible.flatMap(record => record.api_model_config_id ? [record.api_model_config_id] : []));
    const items: PresetSummary[] = visible.map(record => ({
      apiModelConfigId: record.api_model_config_id, apiModelConfigName: record.api_model_config_id ? modelNames.get(record.api_model_config_id) ?? null : null,
      id: record.id, type: presetType.parse(record.type), name: record.name, description: record.description,
      revision: record.revision, createdAt: record.created_at, updatedAt: record.updated_at,
    }));
    return { items, hasMore: records.length > page.limit };
  }

  create(input: CreatePresetInput): Preset {
    const { id: provided, ...fields } = input;
    const id = provided === undefined ? randomUUID() : z.string().trim().min(1).parse(provided);
    const value = presetValueSchema.parse(fields);
    if (value.apiModelConfigId) this.models.require(value.apiModelConfigId);
    this.#repository.create(id, value);
    return this.require(id);
  }

  update(id: string, input: UpdatePresetInput, expectedRevision?: number): Preset | null {
    const patch = patchSchema.parse(input);
    const current = this.get(id);
    if (!current) return null;
    if (patch.type && patch.type !== current.type) throw new AppError('PRESET_TYPE_MISMATCH');
    const value = presetValueSchema.parse({
      type: current.type,
      apiModelConfigId: patch.apiModelConfigId === undefined ? current.apiModelConfigId : patch.apiModelConfigId,
      name: patch.name ?? current.name,
      description: patch.description === undefined ? current.description : patch.description,
      config: patch.config === undefined ? current.config : patch.config,
    });
    if (value.apiModelConfigId) this.models.require(value.apiModelConfigId);
    if (expectedRevision !== undefined && (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1)) throw new AppError('INVALID_REQUEST');
    if (!this.#repository.update(id, value, expectedRevision ?? current.revision)) throw new AppError('PRESET_REVISION_CONFLICT');
    return this.require(id);
  }

  delete(id: string): boolean {
    return this.#repository.delete(id);
  }
}
