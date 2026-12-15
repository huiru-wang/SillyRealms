import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { AppError } from '../../platform/errors.js';
import { builtinPresets } from './default.js';
import { loadInitialData, resourceError } from '../../infrastructure/initial-data/catalog.js';
import { PresetRepository, type StoredPreset, type StoredPresetSummary } from './repository.js';
import { presetDocumentSchema, type PresetDocument, presetValueSchema } from './schema.js';
import type { CreatePresetInput, Preset, PresetListOptions, PresetPage, PresetSummary, PresetValue, UpdatePresetInput } from './types.js';

export type { CreatePresetInput, Preset, PresetListOptions, PresetPage, PresetSummary, UpdatePresetInput } from './types.js';
export type { NarrativePresetConfig, PresetNode } from './schema.js';
export type { PresetDocument } from './schema.js';
export type PresetReader = Pick<PresetService, 'get' | 'require' | 'requireSummary' | 'list' | 'listPage' | 'getDefault' | 'parseDocument'>;

const presetType = z.literal('narrative');
const patchSchema = z.object({
  type: presetType.optional(), name: z.string().optional(), description: z.string().nullable().optional(),
  config: z.unknown().optional(),
}).strict().refine(value => Object.values(value).some(item => item !== undefined), '预设更新不能为空');
const listSchema = z.object({
  type: presetType.default('narrative'),
  limit: z.number().int().min(1).max(1000).default(100),
  offset: z.number().int().min(0).default(0),
}).strict();

function toSummary(record: StoredPresetSummary): PresetSummary {
  return {
    id: record.id, source: record.source, type: presetType.parse(record.type), name: record.name, description: record.description,
    revision: record.revision, createdAt: record.created_at, updatedAt: record.updated_at,
  };
}

function toPreset(record: StoredPreset): Preset {
  return {
    id: record.id, source: record.source,
    revision: record.revision,
    ...presetValueSchema.parse({
      type: record.type,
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

  constructor(db: DatabaseSync, catalog = loadInitialData()) {
    this.#templates = builtinPresets(catalog);
    this.#defaultId = catalog.defaultPresetId;
    this.#repository = new PresetRepository(db);
  }

  getDefault(type: Preset['type'] = 'narrative'): PresetValue {
    const id = this.#defaultId;
    const template = id && this.#templates.get(id);
    if (!template) throw new AppError('PRESET_NOT_FOUND');
    if (template.value.type !== type) throw new AppError('PRESET_TYPE_MISMATCH');
    return structuredClone(template.value);
  }

  /** The initializer moves foreign keys and deletes obsolete rows in the same transaction. */
  prepareV5Reset() {
    const ids = this.#repository.v5Ids();
    if (!ids.length) return null;
    const template = this.getDefault();
    const current = this.#repository.get(this.#defaultId);
    const resetName = !current || ids.includes(this.#defaultId);
    if (!current) this.installDocument(template, this.#defaultId);
    else if (resetName) {
      // Another obsolete row can own the template name until its references are moved.
      if (!this.#repository.update(current.id, { ...template, name: current.name }, current.revision))
        throw new AppError('PRESET_REVISION_CONFLICT');
    }
    return { defaultId: this.#defaultId, obsoleteIds: ids.filter(id => id !== this.#defaultId), resetName };
  }

  restoreDefaultName() {
    const original = this.getDefault().name;
    let name = original;
    for (let suffix = 1; this.#repository.nameTaken(name, this.#defaultId); suffix++) name = original + '(' + suffix + ')';
    if (this.require(this.#defaultId).name !== name) this.update(this.#defaultId, { name });
  }

  ensureBuiltins(): string {
    const legacy = this.#repository.firstLegacyPresetId();
    if (legacy) throw new Error('预设 ' + legacy + ' 的配置版本不受支持，当前需要 schemaVersion 6。');
    for (const [id, { file, value }] of this.#templates) {
      try {
        this.installDocument(value, id);
      } catch (error) {
        throw resourceError('presets/' + file + ' (' + id + ')', error);
      }
    }
    return this.#defaultId;
  }

  existingIds(ids: string[]) {
    return this.#repository.existingIds(ids);
  }

  importFromPlugin(id: string, source: string, document: PresetDocument) {
    let name = document.name;
    for (let suffix = 1; this.#repository.nameTaken(name, id); suffix++) {
      name = document.name + '(' + suffix + ')';
    }
    this.#repository.importFromPlugin(id, source, {...document, name});
  }

  parseDocument(input: unknown): PresetDocument {
    return presetDocumentSchema.parse(input);
  }

  importDocument(input: unknown): Preset {
    // Earlier v6 exports included sampling overrides alongside the context strategy.
    const legacy = z.object({ config: z.object({ modelParameters: z.unknown() }).passthrough() }).passthrough().safeParse(input);
    if (legacy.success && Object.hasOwn(legacy.data.config, 'modelParameters')) {
      const config = { ...legacy.data.config };
      Reflect.deleteProperty(config, 'modelParameters');
      input = { ...legacy.data, config };
    }
    return this.installDocument(this.parseDocument(input));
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

  require<T extends Preset['type']>(id: string, expectedType: T): Extract<Preset, { type: T }>;
  require(id: string): Preset;
  require(id: string, expectedType?: Preset['type']): Preset {
    const value = this.get(id);
    if (!value) throw new AppError('PRESET_NOT_FOUND');
    if (expectedType && value.type !== expectedType) throw new AppError('PRESET_TYPE_MISMATCH');
    return value;
  }

  requireSummary(id: string): PresetSummary {
    const record = this.#repository.getSummary(id);
    if (!record) throw new AppError('PRESET_NOT_FOUND');
    if (record.type !== 'narrative') throw new AppError('PRESET_TYPE_MISMATCH');
    return toSummary(record);
  }

  list(options: PresetListOptions = {}): Preset[] {
    return this.#repository.list(listSchema.parse(options)).map(toPreset);
  }

  listPage(options: PresetListOptions = {}): PresetPage {
    const page = listSchema.parse(options);
    const records = this.#repository.listSummaries({ ...page, limit: page.limit + 1 });
    const visible = records.slice(0, page.limit);
    const items = visible.map(toSummary);
    return { items, hasMore: records.length > page.limit };
  }

  create(input: CreatePresetInput): Preset {
    const { id: provided, ...fields } = input;
    const id = provided === undefined ? randomUUID() : z.string().trim().min(1).parse(provided);
    const value = presetValueSchema.parse(fields);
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
      name: patch.name ?? current.name,
      description: patch.description === undefined ? current.description : patch.description,
      config: patch.config === undefined ? current.config : patch.config,
    });
    if (expectedRevision !== undefined && (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1)) throw new AppError('INVALID_REQUEST');
    if (!this.#repository.update(id, value, expectedRevision ?? current.revision)) throw new AppError('PRESET_REVISION_CONFLICT');
    return this.require(id);
  }

  delete(id: string): boolean {
    return this.#repository.delete(id);
  }
}
