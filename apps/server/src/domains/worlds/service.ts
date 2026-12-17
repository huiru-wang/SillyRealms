import { WORLD_CARD_VERSION } from '@sillyrealms/sdk/world-card-version';
import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { JsonObject, JsonValue } from '../../infrastructure/database/connection.js';
import type { RuntimeCache, WorldUpdatePermit } from '../../infrastructure/cache/index.js';
import { AppError } from '../../platform/errors.js';
import type { AgentRegistry } from '../../module/agent/definitions.js';
import { assertWorldId, exportFilename, WORLD_JSON_LIMIT, WORLD_ZIP_LIMIT, WorldFileStore, type OriginalFormat, type PackageFile, type ImportFileStage, type WorldDownload, type WorldOriginal, type WorldPaths, type ReleaseIndexSnapshot } from './files.js';
import type { AssetPayload } from '../../platform/asset-file-write.js';
import { cardToWorld, worldToCard } from './parser.js';
import { openingSchema, validateCharacters, validateWorldExtensions, validateWorldStateDefinition, validateWorldPublication } from './validation.js';
import { readComponents } from './assets.js';
import { buildWorldPackage, readImportPackage } from './archive.js';
import { assertWorldReplacementCompatible } from './update-validation.js';
import { WorldRepository, type WorldContentRow, type WorldRow } from './repository.js';
import {
  worldContentFields, type CreateWorld, type WorldContent, type WorldListOptions, type WorldPatch, type World, type WorldPage, type WorldTag, type WorldManagementPatch, type WorldUpdateSource,
} from './types.js';

export type WorldOpening = z.infer<typeof openingSchema>;
export type { CreateWorld, WorldContent, WorldPresentation, WorldListOptions, WorldPage, WorldPatch, World, WorldTag, WorldSummary, WorldDetail, WorldManagementPatch, WorldPublication, WorldUpdateSource } from './types.js';
export type { OriginalFormat, PackageFile, WorldDownload, WorldOriginal, WorldPaths, ReleaseIndexSnapshot } from './files.js';

export { assertWorldReplacementCompatible } from './update-validation.js';
export { narrativeResourceVariables } from './resource-variables.js';
export { validateWorldPublication } from './validation.js';

export type WorldContentDownload = WorldDownload & { revision: number; readEpoch: number };
type WorldReadSnapshot = Pick<World, 'id' | 'revision'> & { readEpoch: number };
export type WorldReplacementOptions = {
  expectedRevision: number;
  sourceId: string;
  updateUrl?: string;
  manualMatch?: 'id' | 'name';
  userCharacterIds: readonly string[];
  agentIds: readonly string[];
  permit: WorldUpdatePermit;
  guard?: (snapshot: ReleaseIndexSnapshot | null) => void;
};

export interface WorldReader {
  get(id: string): World | null;
  require(id: string): World;
  getState(worldId: string): JsonObject | null;
}
export const worldImportLimits = { json: WORLD_JSON_LIMIT, zip: WORLD_ZIP_LIMIT } as const;
export type WorldImportInput = { format: OriginalFormat; bytes: Uint8Array };
export type PreparedWorldImport = Readonly<{ id: string; content: CreateWorld & { id: string } }>;
export type { WorldCard } from './validation.js';
export { inspectWorldSource, prepareWorldSourcePackage } from './authoring.js';
export type { WorldSourceInspection, PreparedWorldSourcePackage } from './authoring.js';

type WorldDependencies = { agents: AgentRegistry; cache: RuntimeCache };
const nullableTextFields = ['cover', 'defaultAgentId'] as const;

function nonblank(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new AppError('INVALID_WORLD_FIELD', field);
  return value.trim();
}

function inputKeys(input: object, allowed: readonly string[]): void {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new AppError('INVALID_WORLD_FIELD');
  for (const key of Object.keys(input)) {
    if (!allowed.includes(key)) throw new AppError('INVALID_WORLD_FIELD', key);
  }
}

function tagsFrom(input: readonly string[]): string[] {
  if (!Array.isArray(input)) throw new AppError('INVALID_WORLD_TAGS');
  return [...new Set(input.map(name => nonblank(name, 'tags')))];
}

function normalizeContent(input: WorldContent): WorldContent {
  const content = { ...input, name: nonblank(input.name, 'name'), specVersion: nonblank(input.specVersion, 'specVersion') };
  for (const field of nullableTextFields) {
    const value = input[field];
    if (value === null) continue;
    if (typeof value !== 'string') throw new AppError('INVALID_WORLD_FIELD', field);
    content[field] = field === 'defaultAgentId' ? nonblank(value, field) : value;
  }
  content.publication = validateWorldPublication(content.publication);
  if (content.specVersion !== WORLD_CARD_VERSION) throw new AppError('INVALID_WORLD_CARD', 'Unsupported world card format');
  if (content.extensions !== null) validateWorldExtensions(content.extensions);
  return content;
}

function initialContent(input: CreateWorld): WorldContent {
  return {
    specVersion: input.specVersion,
    publication: input.publication,
    name: input.name,
    presentation: input.presentation ?? null,
    cover: input.cover ?? null,
    characters: input.characters,
    openings: input.openings,
    resources: input.resources ?? null,
    lorebook: input.lorebook ?? null,
    stateDefinition: input.stateDefinition ?? null,
    ui: input.ui ?? null,
    extensions: input.extensions ?? null,
    defaultAgentId: input.defaultAgentId ?? null,
  };
}

function coverMosaicEnabled(extensions: JsonValue): boolean {
  return extensions !== null && typeof extensions === 'object' && !Array.isArray(extensions) && extensions.cover_mosaic_enabled === true;
}

function withCoverMosaic(extensions: JsonValue, enabled: boolean): JsonObject {
  const current = extensions ?? {};
  validateWorldExtensions(current);
  return { ...current, cover_mosaic_enabled: enabled };
}

function toWorld(row: WorldRow): World {
  return {
    ...(row.updateSourceId ? {updateSourceId: row.updateSourceId} : {}),
    id: row.id, revision: row.revision, coverMosaicEnabled: coverMosaicEnabled(row.extensions_json), specVersion: row.spec_version, publication: row.publication_json, name: row.name, presentation: row.presentation_json, cover: row.cover,
    resources: row.resources_json,
    characters: row.characters_json, openings: row.openings_json, lorebook: row.lorebook_json,
    stateDefinition: row.state_definition_json, ui: row.ui_json, extensions: row.extensions_json,
    defaultAgentId: row.default_agent_id,
    state: row.state, tags: row.tags, createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

function toContentRow(content: WorldContent): WorldContentRow {
  return {
    spec_version: content.specVersion, publication_json: content.publication, name: content.name, presentation_json: content.presentation, cover: content.cover,
    resources_json: content.resources,
    characters_json: content.characters, openings_json: content.openings, lorebook_json: content.lorebook,
    state_definition_json: content.stateDefinition, ui_json: content.ui, extensions_json: content.extensions,
    default_agent_id: content.defaultAgentId,
  };
}

/** Public world operations. Other modules use this service, never world storage directly. */
export class WorldService {
  readonly #repository: WorldRepository;
  readonly #files: WorldFileStore;
  readonly #dependencies: WorldDependencies;
  readonly #initialContentKey = randomUUID();
  readonly #installedContentKeys = new Map<string, string>();
  readonly #imports = new WeakMap<PreparedWorldImport, ImportFileStage>();

  constructor(db: DatabaseSync, dependencies: WorldDependencies, dataRoot: string) {
    this.#repository = new WorldRepository(db);
    this.#files = new WorldFileStore(dataRoot);
    this.#dependencies = dependencies;
  }


  get(id: string): World | null {
    const row = this.#repository.get(id);
    return row ? toWorld(row) : null;
  }

  require(id: string): World {
    const world = this.get(id);
    if (!world) throw new AppError('WORLD_NOT_FOUND');
    return world;
  }

  exists(id: string): boolean { return this.#repository.exists(id); }

  requireFileIdentity(id: string) {
    const identity = this.#repository.fileIdentity(id);
    if (!identity) throw new AppError('WORLD_NOT_FOUND');
    return identity;
  }

  downloadIdentity(id: string, path: string, file: WorldContentDownload): string {
    this.#dependencies.cache.assertWorldRead(id, file.readEpoch);
    const world = this.requireFileIdentity(id);
    if (world.revision !== file.revision) throw new AppError('WORLD_REVISION_CONFLICT');
    return JSON.stringify([world.id, world.version, world.revision, path, file.size, file.identity]);
  }

  contentKey(worldId: string): string {
    return this.#installedContentKeys.get(worldId) ?? this.#initialContentKey;
  }

  importCandidates(id: string, name: string) {
    return this.#repository.importCandidates(id, name);
  }

  listUpdateSources(): WorldUpdateSource[] {
    return this.#repository.listUpdateSources();
  }

  readReleaseIndex(worldId: string): Promise<ReleaseIndexSnapshot | null> {
    assertWorldId(worldId);
    if (!this.#repository.exists(worldId)) return Promise.resolve(null);
    return this.#files.readReleaseIndex(worldId);
  }

  saveReleaseIndex(
    worldId: string,
    input: { sourceId: string; updateUrl: string; text: string },
    isCurrent: () => boolean,
  ): Promise<ReleaseIndexSnapshot | null> {
    return this.#files.saveReleaseIndex(worldId, input.text, () => {
      const current = this.get(worldId);
      return !!current && (current.updateSourceId ?? current.id) === input.sourceId &&
        current.publication.update_url === input.updateUrl && isCurrent();
    });
  }

  namesByIds(ids: readonly string[]): Map<string, string> {
    return this.#repository.namesByIds(ids);
  }


  list(options: WorldListOptions = {}): World[] {
    return this.#repository.list(this.listOptions(options)).map(toWorld);
  }

  listPage(options: WorldListOptions = {}): WorldPage {
    const pagination = this.listOptions(options);
    const items = this.#repository.listSummaries({ ...pagination, limit: pagination.limit + 1 });
    return { items: items.slice(0, pagination.limit).map(row => ({ ...(row.updateSourceId ? {updateSourceId: row.updateSourceId} : {}), id: row.id, name: row.name, publication: row.publication, cover: row.cover, coverMosaicEnabled: row.cover_mosaic_enabled, tags: row.tags, createdAt: row.created_at, updatedAt: row.updated_at })), hasMore: items.length > pagination.limit };
  }

  private listOptions(options: WorldListOptions) {
    const result = z.object({
      q: z.string().trim().max(200).optional(), tag: z.union([z.string().trim().min(1), z.array(z.string().trim().min(1))]).optional(),
      limit: z.number().int().min(1).max(200).default(50), offset: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER - 201).default(0),
      before: z.object({ createdAt: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER), id: z.string().min(1) }).strict().optional(),
    }).strict().safeParse(options);
    if (!result.success) throw new AppError('INVALID_WORLD_PAGINATION');
    return result.data;
  }

  updateManagement(id: string, input: WorldManagementPatch): World {
    this.#dependencies.cache.assertWorldWrite(id);
    const value = z.object({
      name: z.string().trim().min(1).optional(), tags: z.array(z.string().trim().min(1)).optional(),
      coverMosaicEnabled: z.boolean().optional(),
      defaultAgentId: z.string().trim().min(1).nullable().optional(),
      expectedRevision: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    }).strict().refine(value => Object.keys(value).length > 1, '更新不能为空').parse(input);
    const current = this.require(id);
    if (current.revision !== value.expectedRevision) throw new AppError('WORLD_REVISION_CONFLICT');
    this.checkReferences({ ...current, ...value });
    const patch = {
      ...(value.name !== undefined ? { name: value.name } : {}),
      ...(value.coverMosaicEnabled !== undefined ? { extensions_json: withCoverMosaic(current.extensions, value.coverMosaicEnabled) } : {}),
      ...(value.defaultAgentId !== undefined ? { default_agent_id: value.defaultAgentId } : {}),
    };
    const row = this.#repository.updateManagement(id, patch, value.tags === undefined ? undefined : tagsFrom(value.tags), value.expectedRevision);
    if (!row) throw new AppError('WORLD_REVISION_CONFLICT');
    return toWorld(row);
  }

  async getComponents(id: string) {
    const readEpoch = this.#dependencies.cache.captureWorldRead(id);
    const world = { ...this.require(id), readEpoch };
    const result = await readComponents(world.ui?.components ?? [], path => this.#files.resolvePackageFile(id, path))
      .catch(error => this.failRead(world, error));
    this.assertRead(world);
    return result;
  }

  create(input: CreateWorld, sourceId?: string): World {
    inputKeys(input, [...worldContentFields, 'id', 'state', 'tags']);
    const id = input.id ?? randomUUID();
    assertWorldId(id);
    this.#dependencies.cache.assertWorldWrite(id);
    const content = normalizeContent(initialContent(input));
    const tags = tagsFrom(input.tags === undefined ? [] : input.tags);
    const { data } = worldToCard({ ...content, id, tags });
    content.ui = data.ui ?? null;
    content.characters = data.characters;
    content.resources = data.resources ?? null;
    this.checkReferences(content);
    const created = toWorld(this.#repository.create(id, toContentRow(content), tags, input.state === undefined ? {} : input.state, content.publication.update_url && sourceId !== id ? sourceId : undefined));
    this.#installedContentKeys.set(id, randomUUID());
    return created;
  }

  update(id: string, patch: WorldPatch): World | null {
    this.#dependencies.cache.assertWorldWrite(id);
    // World definition edits cannot overwrite a runtime snapshot.
    inputKeys(patch, [...worldContentFields, 'tags']);
    const current = this.get(id);
    if (!current) return null;
    const changes = Object.entries(patch).filter(([, value]) => value !== undefined);
    if (!changes.length) return current;
    const next = normalizeContent({ ...current, ...Object.fromEntries(changes) });
    // Source changes require a future queued cache invalidation operation.
    if (current.publication.update_url !== next.publication.update_url) throw new AppError('WORLD_UPDATE_SOURCE_CHANGED');
    if (patch.stateDefinition != null) validateWorldStateDefinition(patch.stateDefinition);
    if (patch.characters !== undefined) next.characters = validateCharacters(patch.characters);
    const tags = patch.tags === undefined ? undefined : tagsFrom(patch.tags);
    const { data } = worldToCard({ ...next, id, tags: tags ?? current.tags });
    next.ui = data.ui ?? null;
    next.resources = data.resources ?? null;
    this.checkReferences(next);
    const updated = toWorld(this.#repository.update(id, toContentRow(next), tags));
    if (patch.ui !== undefined) this.#installedContentKeys.set(id, randomUUID());
    return updated;
  }

  listTags(): WorldTag[] {
    return this.#repository.listTags().map(row => ({ name: row.name, worldCount: row.world_count }));
  }

  moveTag(name: string, target: string, after: boolean): void {
    this.#repository.moveTag(name, target, after);
  }

  renameTag(name: string, newName: string): void {
    this.#repository.renameTag(nonblank(name, 'name'), nonblank(newName, 'newName'), id => this.#dependencies.cache.assertWorldWrite(id));
  }

  deleteTag(name: string): void {
    this.#repository.deleteTag(name, id => this.#dependencies.cache.assertWorldWrite(id));
  }

  deleteRecord(id: string): boolean {
    assertWorldId(id);
    this.#dependencies.cache.assertWorldWrite(id);
    const deleted = this.#repository.delete(id);
    if (deleted) this.#installedContentKeys.delete(id);
    return deleted;
  }

  async deleteFiles(id: string): Promise<boolean> {
    assertWorldId(id);
    this.#dependencies.cache.assertWorldWrite(id);
    try {
      return await this.#files.remove(id);
    } catch {
      // Retrying also cleans up a directory whose DB row was already deleted.
      throw new AppError('WORLD_FILES_DELETE_FAILED');
    }
  }

  /** Single-world cleanup used by import compensation; management deletion is a usecase. */
  async delete(id: string): Promise<boolean> {
    const dbDeleted = this.deleteRecord(id);
    const filesRemoved = await this.deleteFiles(id);
    return dbDeleted || filesRemoved;
  }

  requireOpening(worldId: string, openingId: string): WorldOpening {
    const world = this.require(worldId);
    const raw = world.openings.find(item => item !== null && typeof item === 'object' && !Array.isArray(item) && item.id === openingId);
    if (raw === undefined) throw new AppError('INVALID_SESSION_OPENING');
    const result = openingSchema.safeParse(raw);
    if (!result.success) throw new AppError('INVALID_WORLD_CARD', '开局结构无效');
    return result.data;
  }

  getState(worldId: string): JsonObject | null {
    assertWorldId(worldId);
    return this.#repository.getState(worldId);
  }

  /** Snapshot persistence only; state definitions and update rules belong to StateService. */
  setState(worldId: string, value: JsonObject): JsonObject {
    assertWorldId(worldId);
    this.#dependencies.cache.assertGlobalStateWrite(worldId);
    const state = this.#repository.setState(worldId, value);
    if (state === null) throw new AppError('WORLD_NOT_FOUND');
    return state;
  }

  paths(worldId: string): WorldPaths {
    return this.#files.paths(worldId);
  }

  async saveOriginal(worldId: string, format: OriginalFormat, bytes: Uint8Array): Promise<void> {
    this.#dependencies.cache.assertWorldWrite(worldId);
    const revision = this.require(worldId).revision;
    await this.#files.saveOriginal(worldId, format, bytes, () => {
      this.#dependencies.cache.assertWorldWrite(worldId);
      const current = this.get(worldId);
      if (current && current.revision !== revision) throw new AppError('WORLD_REVISION_CONFLICT');
    });
  }

  async readOriginal(worldId: string): Promise<WorldOriginal | null> {
    const readEpoch = this.#dependencies.cache.captureWorldRead(worldId);
    const world = this.#repository.fileIdentity(worldId);
    if (!world) return null;
    const snapshot = { ...world, readEpoch };
    const result = await this.#files.readOriginal(worldId).catch(error => this.failRead(snapshot, error));
    this.assertRead(snapshot);
    return result;
  }

  async resolvePackageFile(worldId: string, relativePath: string): Promise<PackageFile & { revision: number; readEpoch: number }> {
    const world = this.captureRead(worldId);
    const file = await this.#files.resolvePackageFile(worldId, relativePath).catch(error => this.failRead(world, error));
    this.assertRead(world);
    return { ...file, revision: world.revision, readEpoch: world.readEpoch };
  }

  async openOriginal(worldId: string, signal?: AbortSignal): Promise<WorldContentDownload> {
    const world = this.captureRead(worldId);
    const download = await this.#files.openOriginal(worldId, signal).catch(error => this.failRead(world, error));
    if (!download) {
      this.assertRead(world);
      throw new AppError('WORLD_ORIGINAL_NOT_FOUND');
    }
    return this.checkedDownload(world, download);
  }

  captureAssetOwner(worldId: string) {
    const snapshot = this.captureRead(worldId);
    const key = this.contentKey(worldId);
    return () => {
      this.assertRead(snapshot);
      if (this.contentKey(worldId) !== key) throw new AppError('WORLD_REVISION_CONFLICT');
    };
  }

  async writeAsset(worldId: string, path: string, body: AssetPayload, signal?: AbortSignal, check?: () => void) {
    const world = this.captureRead(worldId);
    const guard = () => {
      check?.();
      this.#dependencies.cache.assertWorldWrite(worldId);
      this.assertRead(world);
    };
    guard();
    return this.#files.writeAsset(worldId, path, body, signal, guard);
  }

  async openPackageFile(worldId: string, relativePath: string, signal?: AbortSignal, range?: string): Promise<WorldContentDownload> {
    const world = this.captureRead(worldId);
    const download = await this.#files.openPackageFile(worldId, relativePath, signal, range).catch(error => this.failRead(world, error));
    return this.checkedDownload(world, download);
  }

  exportFilename(worldName: string): string {
    return exportFilename(worldName);
  }

  async prepareImport(input: WorldImportInput, targetId?: string): Promise<PreparedWorldImport> {
    let files: ImportFileStage;
    try { files = await this.#files.stageImport(targetId ?? randomUUID(), input.format, input.bytes); }
    catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError('WORLD_IMPORT_FAILED');
    }
    try {
      const card = await readImportPackage(files);
      files.worldId = targetId ?? card.data.id;
      const stage = Object.freeze({ id: files.worldId, content: cardToWorld(card) });
      this.#imports.set(stage, files);
      return stage;
    } catch (error) {
      try { await this.#files.discardImport(files); }
      catch { throw new AppError('WORLD_IMPORT_CLEANUP_FAILED'); }
      if (error instanceof AppError) throw error;
      throw new AppError('WORLD_IMPORT_FAILED');
    }
  }

  async publishImport(stage: PreparedWorldImport, create: () => World, replaceOrphan = false): Promise<World> {
    const files = this.importFiles(stage);
    const checkMissing = () => {
      this.#dependencies.cache.assertWorldWrite(stage.id);
      if (this.get(stage.id)) throw new AppError('RESOURCE_CONFLICT');
    };
    checkMissing();
    try { return await this.#files.publishImport(files, create, replaceOrphan ? checkMissing : undefined); }
    catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError('WORLD_IMPORT_FAILED');
    }
  }

  /** Files and the world-only CAS commit share one filesystem serialization interval. */
  async applyPreparedReplacement(stage: PreparedWorldImport, options: WorldReplacementOptions): Promise<World> {
    const files = this.importFiles(stage);
    if (files.published) throw new AppError('INVALID_REQUEST', '替换必须使用独立暂存包');
    const incoming = normalizeContent(initialContent(stage.content));
    incoming.ui = worldToCard({ ...incoming, id: stage.content.id, tags: stage.content.tags ?? [] }).data.ui ?? null;
    const available = this.#dependencies.agents.validate(incoming.extensions?.agents);
    const changesSource = options.manualMatch !== undefined && stage.content.id !== options.sourceId;
    const current = (snapshot: ReleaseIndexSnapshot | null): World => {
      this.#dependencies.cache.assertWorldWrite(stage.id, options.permit);
      const world = this.require(stage.id);
      if (world.revision !== options.expectedRevision) throw new AppError('WORLD_REVISION_CONFLICT');
      if ((world.updateSourceId ?? world.id) !== options.sourceId ||
        world.publication.update_url !== options.updateUrl) throw new AppError('WORLD_UPDATE_SOURCE_CHANGED');
      for (const id of [world.defaultAgentId, ...options.agentIds]) {
        if (id && !available.has(id)) throw new AppError('WORLD_UPDATE_INCOMPATIBLE', '会话 Agent 不可用：' + id);
      }
      const expectedId = options.manualMatch ? world.id : options.sourceId;
      assertWorldReplacementCompatible({ ...world, id: expectedId }, { ...incoming, id: stage.content.id }, options.userCharacterIds, options.manualMatch);
      if (!options.manualMatch && world.publication.release.version === incoming.publication.release.version) {
        throw new AppError('WORLD_UPDATE_INCOMPATIBLE', '不能覆盖为当前发行版本');
      }
      options.guard?.(snapshot);
      return world;
    };
    // replaceImport now owns cleanup; never let ordinary discard delete a recovery backup.
    this.#imports.delete(stage);
    try {
      const installed = await this.#files.replaceImport(files, snapshot => { current(snapshot); }, snapshot => {
        const world = current(snapshot);
        const publication = { ...incoming.publication! };
        // Retain the installed source. Local-only packages omit this optional JSON key.
        if (!changesSource) {
          if (options.updateUrl === undefined) delete publication.update_url;
          else publication.update_url = options.updateUrl;
        }
        const content: WorldContent = {
          ...incoming,
          name: world.name,
          defaultAgentId: world.defaultAgentId,
          extensions: withCoverMosaic(incoming.extensions, world.coverMosaicEnabled),
          publication,
        };
        const row = this.#repository.replaceContent(stage.id, toContentRow(content), options.expectedRevision,
          publication.update_url && stage.content.id !== stage.id ? stage.content.id : undefined);
        if (!row) throw new AppError('WORLD_REVISION_CONFLICT');
        return toWorld(row);
      }, changesSource);
      this.#installedContentKeys.set(stage.id, randomUUID());
      return installed;
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError('WORLD_UPDATE_REPLACE_FAILED');
    }
  }

  async discardImport(stage: PreparedWorldImport): Promise<void> {
    const files = this.#imports.get(stage);
    if (!files) return;
    // A failed import must never remove a different or already-persisted world.
    if (files.published && this.get(stage.id)) throw new AppError('WORLD_IMPORT_CLEANUP_FAILED');
    try {
      await this.#files.discardImport(files);
      this.#imports.delete(stage);
    } catch { throw new AppError('WORLD_IMPORT_CLEANUP_FAILED'); }
  }

  finishImport(stage: PreparedWorldImport): void {
    this.#imports.delete(stage);
  }

  private importFiles(stage: PreparedWorldImport): ImportFileStage {
    const files = this.#imports.get(stage);
    if (!files) throw new AppError('INVALID_REQUEST', '世界导入暂存句柄无效');
    return files;
  }

  async buildExport(world: World, signal?: AbortSignal): Promise<WorldContentDownload> {
    const snapshot = { ...world, readEpoch: this.#dependencies.cache.captureWorldRead(world.id) };
    this.assertRead(snapshot);
    const card = worldToCard(world);
    // An independently exported ID cannot advertise an index that identifies another card.
    if (world.updateSourceId) delete card.data.publication.update_url;
    try {
      const exported = await buildWorldPackage(this.#files, world.id, card);
      try {
        this.assertRead(snapshot);
        const download = await this.#files.openExport(exported.path, this.exportFilename(world.name), exported.cleanup, signal);
        return await this.checkedDownload(snapshot, download);
      } catch (error) { await exported.cleanup(); throw error; }
    } catch (error) {
      this.assertRead(snapshot);
      if (error instanceof AppError) throw error;
      throw new AppError('WORLD_EXPORT_FAILED');
    }
  }

  private captureRead(id: string): WorldReadSnapshot {
    const readEpoch = this.#dependencies.cache.captureWorldRead(id);
    return { ...this.requireFileIdentity(id), readEpoch };
  }

  private assertRead(world: WorldReadSnapshot): void {
    this.#dependencies.cache.assertWorldRead(world.id, world.readEpoch);
    if (this.requireFileIdentity(world.id).revision !== world.revision) throw new AppError('WORLD_REVISION_CONFLICT');
  }

  private failRead(world: WorldReadSnapshot, error: unknown): never {
    this.assertRead(world);
    throw error;
  }

  private async checkedDownload(world: WorldReadSnapshot, download: WorldDownload): Promise<WorldContentDownload> {
    try {
      this.assertRead(world);
      return { ...download, revision: world.revision, readEpoch: world.readEpoch };
    } catch (error) {
      await download.body.cancel().catch(() => {});
      throw error;
    }
  }

  private checkReferences(content: WorldContent): void {
    const available = this.#dependencies.agents.validate(content.extensions?.agents);
    if (content.defaultAgentId !== null && !available.has(content.defaultAgentId)) throw new AppError('INVALID_REQUEST', 'Unavailable agent: ' + content.defaultAgentId);
  }
}
