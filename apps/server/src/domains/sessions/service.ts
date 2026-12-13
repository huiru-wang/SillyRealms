import type { LoadedMaterial } from './types.js';
import { narrativeStopReasonSchema } from '../../shared/turn-outcome.js';
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { JsonObject, JsonValue } from '../../infrastructure/database/connection.js';
import type { RuntimeCache, RunWritePermit } from '../../infrastructure/cache/index.js';
import { AppError } from '../../platform/errors.js';
import type { ModelThinkingReader, ModelReader } from '../models/index.js';
import type { PresetReader } from '../presets/index.js';
import type { WorldReader } from '../worlds/index.js';
import { SessionRepository, type EntryRow, type SessionRow } from './repository.js';
import { createSessionSchema, identifier, sessionGroupPageSchema, sessionListSchema, updateSessionSchema } from './schema.js';
import type { CreateSessionInput, RequestMetrics, SessionEntry, SessionListOptions, SessionGroupOptions, WorldSessionGroup, SessionPage, Session, UpdateSessionInput, NarrativeStopReason } from './types.js';
import { aggregateUsage, publicMessage, runOptionsSchema, type decodeRun, type RunMessage, type MessageInput, type RunOptions, type SummaryInput, type CompactionInput } from './run.js';

export type { CreateSessionInput, RequestMetrics, SessionEntry, SessionListOptions, SessionGroupOptions, WorldSessionGroup, SessionPage, Session, UpdateSessionInput, NarrativeStopReason } from './types.js';
export type { RunUsage, RunOptions, MessageInput, RunMessage } from './run.js';

export type { ContextActivation } from './context-activation.js';
import type { ContextActivation } from './context-activation.js';
export { createSessionSchema, sessionGroupPosition } from './schema.js';


type Dependencies = { worlds: WorldReader; presets: PresetReader; models: ModelReader; catalog: ModelThinkingReader; cache: RuntimeCache };

function toSession(row: SessionRow): Session {
  return {
    id: row.id, worldId: row.world_id, runtimeConfig: row.runtime_config,
    userCharacterId: row.user_character_id, tipEntryId: row.tip_entry_id, title: row.title,
    state: row.state, createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

function toSessionEntry(row: EntryRow): SessionEntry {
  const kind = row.type === 'model_message'
    ? { type: 'model_message' as const, role: row.role }
    : row.type === 'message'
    ? { type: 'message' as const, role: row.role }
    : row.type === 'material' ? { type: 'material' as const, role: row.role, materialId: row.materialId }
    : { type: 'compaction' as const, role: null };
  return {
    ...kind,
    id: row.id, sessionId: row.session_id, parentId: row.parent_id, runId: row.run_id, seq: row.seq,
    timestamp: row.timestamp, payload: row.payload,
    extData: row.ext_data, status: row.status,
    createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

function projectRun(run: ReturnType<typeof decodeRun>, messages: RunMessage[]) {
  return {
    id: run.id, status: run.status, stopReason: run.stopReason, hasRunState: run.hasRunState,
    ...(run.metrics.main?.budgetFailure ? { budgetFailure: run.metrics.main.budgetFailure } : {}),
    createdAt: run.createdAt, finishedAt: run.finishedAt, usage: aggregateUsage([run.metrics]), messages,
  };
}

/** Public session operations. Cross-module checks use services; persistence stays private. */
export class SessionService {
  readonly #repository: SessionRepository;
  readonly #dependencies: Dependencies;

  constructor(db: DatabaseSync, dependencies: Dependencies) {
    this.#repository = new SessionRepository(db);
    this.#dependencies = dependencies;
  }

  usesModel(id: string): boolean { return this.#repository.usesModel(id); }

  exists(id: string): boolean {
    return this.#repository.exists(identifier.parse(id));
  }

  get(id: string): Session | null {
    const row = this.#repository.get(identifier.parse(id));
    return row ? toSession(row) : null;
  }

  #assertSessionWrite(id: string, permit?: RunWritePermit): void {
    this.#dependencies.cache.assertSessionWrite(id, permit, this.get(id)?.worldId);
  }

  #assertRunWrite(sessionId: string, runId: string, permit: RunWritePermit): void {
    const { worldId } = this.require(sessionId);
    this.#dependencies.cache.assertSessionWrite(sessionId, permit, worldId);
    if (permit.runId !== runId || permit.worldId !== worldId) throw new AppError('SESSION_WRITE_LOCKED');
  }

  #assertStateWrite(id: string, permit?: RunWritePermit): void {
    this.#dependencies.cache.assertStateWrite(id, permit, this.get(id)?.worldId);
  }

  create(input: CreateSessionInput): Session {
    const value = createSessionSchema.parse(input);
    this.#dependencies.cache.assertWorldWrite(value.worldId);
    if (value.id !== undefined) this.#assertSessionWrite(value.id);
    const world = this.#dependencies.worlds.require(value.worldId);
    if (!world.characters.some(character => character && typeof character === 'object' && !Array.isArray(character)
      && character.id === value.userCharacterId && character.user_selectable === true)) {
      throw new AppError('INVALID_SESSION_CHARACTER');
    }
    const config = value.runtimeConfig;
    this.#validateConfigReferences(config);
    return toSession(this.#repository.create({ ...value, id: value.id ?? randomUUID() }));
  }

  list(options: SessionListOptions = {}): Session[] {
    return this.#repository.list(sessionListSchema.parse(options)).map(toSession);
  }

  listPage(options: SessionListOptions = {}): SessionPage {
    const page = this.#repository.listPage(sessionListSchema.parse(options));
    return { items: page.items.map(toSession), hasMore: page.hasMore };
  }

  listIds(): string[] {
    return this.#repository.listIds();
  }

  listWorldGroups(options: SessionGroupOptions, visibleIds?: readonly string[]) {
    const page = this.#repository.listWorldGroups(sessionGroupPageSchema.parse(options), visibleIds);
    const byWorld = new Map<string, WorldSessionGroup['sessions']>(
      page.worldIds.map(id => [id, []])
    );
    for (const row of page.rows) {
      byWorld.get(String(row.world_id))!.push({
        id: String(row.id), title: row.title === null ? null : String(row.title), updatedAt: Number(row.updated_at),
      });
    }
    const items = Array.from(byWorld, ([worldId, sessions]) => ({
      worldId, lastSessionUpdatedAt: sessions[0]!.updatedAt, sessionCount: sessions.length, sessions,
    }));
    return { items, hasMore: page.hasMore };
  }

  countByWorldIds(worldIds: readonly string[]): Record<string, number> {
    return this.#repository.countByWorldIds([...new Set(worldIds.map(id => identifier.parse(id)))]);
  }


  listUsingPreset(presetId: string) {
    return this.#repository.listUsingPreset(presetId);
  }

  listIdsByWorld(worldId: string): string[] {
    return this.#repository.listIdsByWorld(identifier.parse(worldId));
  }

  update(id: string, input: UpdateSessionInput): Session {
    this.#assertSessionWrite(identifier.parse(id));
    const patch = updateSessionSchema.parse(input);
    const current = this.require(id);
    if (patch.onlyIfModelUnset && current.runtimeConfig.apiModelConfigId !== null) return current;
    if (patch.expectedModelConfigId !== undefined && patch.expectedModelConfigId !== current.runtimeConfig.apiModelConfigId)
      throw new AppError('REFERENCE_CONFLICT');
    if (patch.runtimeConfig) this.#validateConfigReferences({
      ...patch.runtimeConfig, apiModelConfigId: patch.runtimeConfig.thinkingLevel ? patch.expectedModelConfigId : patch.runtimeConfig.apiModelConfigId,
    });
    return toSession(this.#repository.update(id, patch));
  }

  #validateConfigReferences(config: Partial<Session['runtimeConfig']>) {
    if (config.narrativePresetId) this.#dependencies.presets.require(config.narrativePresetId, 'narrative');
    if (config.apiModelConfigId) {
      const model = this.#dependencies.models.require(config.apiModelConfigId, 'text-generation');
      if (config.thinkingLevel && !this.#dependencies.catalog.thinkingLevels(model.providerId, model.modelId).includes(config.thinkingLevel))
        throw new AppError('MODEL_CAPABILITY_UNSUPPORTED');
    } else if (config.thinkingLevel) throw new AppError('MODEL_CAPABILITY_UNSUPPORTED');
  }

  delete(id: string): boolean {
    this.#assertSessionWrite(identifier.parse(id));
    return this.#repository.delete(identifier.parse(id));
  }

  getEntry(sessionId: string, entryId: string): SessionEntry | null {
    const entry = this.#repository.getEntry(identifier.parse(sessionId), identifier.parse(entryId));
    return entry ? toSessionEntry(entry) : null;
  }

  getContextActivation(sessionId: string) {
    return this.#repository.getContextActivation(identifier.parse(sessionId));
  }

  createOpening(sessionId: string, runId: string, entry: MessageInput, state: JsonValue[] = []) {
    this.#assertSessionWrite(sessionId);
    return publicMessage(toSessionEntry(this.#repository.createRun(sessionId, runId, entry, 'assistant', state)));
  }

  createRun(permit: RunWritePermit, text: string) {
    const { sessionId, runId } = permit;
    this.#assertRunWrite(sessionId, runId, permit);
    if (!text.trim() || text.length > 100_000) throw new AppError('INVALID_REQUEST');
    const entry = this.#repository.createPlayerRun(sessionId, runId, text);
    return { runId, userEntryId: entry.id, tipEntryId: entry.id, userMessage: publicMessage(toSessionEntry(entry)) };
  }

  beginRun(sessionId: string, runId: string, user: MessageInput, permit: RunWritePermit) {
    this.#assertRunWrite(sessionId, runId, permit);
    return toSessionEntry(this.#repository.createRun(sessionId, runId, user, 'user'));
  }

  appendSummary(sessionId: string, input: SummaryInput, permit?: RunWritePermit) {
    if (permit) this.#assertRunWrite(sessionId, input.runId, permit);
    else this.#assertSessionWrite(sessionId);
    return toSessionEntry(this.#repository.appendSummary(sessionId, input));
  }

  appendAssistant(permit: RunWritePermit, message: MessageInput, status: 'streaming' | 'complete' | 'partial') {
    this.#assertRunWrite(permit.sessionId, permit.runId, permit);
    return this.#repository.appendAssistant(permit.sessionId, permit.runId, message, status);
  }

  updateAssistant(permit: RunWritePermit, id: string, content: string, status: 'streaming' | 'complete' | 'partial', reasoning?: string) {
    this.#assertRunWrite(permit.sessionId, permit.runId, permit);
    return this.#repository.updateAssistant(permit.sessionId, permit.runId, id, content, status, reasoning);
  }

  appendMaterials(permit: RunWritePermit, materials: readonly LoadedMaterial[]) {
    this.#assertRunWrite(permit.sessionId, permit.runId, permit);
    return this.#repository.appendMaterials(permit.sessionId, permit.runId, materials);
  }

  saveModelMessage(permit: RunWritePermit, id: string, message: Parameters<SessionRepository['saveModelMessage']>[3],
    status?: 'complete' | 'partial', retainedReasoning?: string) {
    this.#assertRunWrite(permit.sessionId, permit.runId, permit);
    this.#repository.saveModelMessage(permit.sessionId, permit.runId, id, message, status, retainedReasoning);
  }

  latestMainRequest(sessionId: string) { return this.#repository.latestMain(sessionId); }

  recordSummaryAttempt(permit: RunWritePermit, id: string, metrics: RequestMetrics) {
    this.#assertRunWrite(permit.sessionId, permit.runId, permit);
    this.#repository.recordSummaryAttempt(permit.sessionId, permit.runId, id, metrics);
  }

  saveCompaction(permit: RunWritePermit, input: Omit<CompactionInput, 'runId'>) {
    this.#assertRunWrite(permit.sessionId, permit.runId, permit);
    return toSessionEntry(this.#repository.appendSummary(permit.sessionId, { ...input, runId: permit.runId }));
  }

  settleRun(permit: RunWritePermit, reason: NarrativeStopReason | null, metrics: RequestMetrics | null, activation?: ContextActivation) {
    this.#assertRunWrite(permit.sessionId, permit.runId, permit);
    return this.#repository.finishRun(permit.sessionId, permit.runId, narrativeStopReasonSchema.nullable().parse(reason), metrics, activation);
  }

  markStopping(sessionId: string, runId: string) {
    this.#repository.markStopping(sessionId, runId);
  }

  recoverInterruptedRuns() { this.#repository.recoverInterruptedRuns(); }


  listRuns(sessionId: string, options: RunOptions = {}) {
    const { selected, entries, ...page } = this.#repository.readRuns(identifier.parse(sessionId), runOptionsSchema.parse(options));
    const messages = new Map<string, RunMessage[]>(selected.map(run => [run.id, []]));
    for (const entry of entries) messages.get(entry.run_id)!.push(publicMessage(toSessionEntry(entry)));
    return { ...page, items: selected.map(run => projectRun(run, messages.get(run.id)!)) };
  }

  hasRun(sessionId:string,runId:string) { return this.#repository.hasRun(sessionId,runId); }

  getRun(sessionId: string, id: string) {
    const { run, entries } = this.#repository.readRun(sessionId, identifier.parse(id));
    return projectRun(run, entries.map(entry => publicMessage(toSessionEntry(entry))));
  }

  recordedUsage(sessionId: string) {
    const session = this.require(sessionId);
    const records = this.#repository.sessionMetrics(sessionId);
    const usage = aggregateUsage(records);
    const budgetFailure = records.at(-1)?.main?.budgetFailure;
    let latestContext: {
      cacheReadTokens: number | null;
      inputTokens: number | null; contextWindowTokens: number | null; maxContextTokens: number | null; modelId: string; stale: boolean; legacyLimit?: true;
      contextComposition?: { systemBytes: number; summaryBytes: number; historyBytes: number };
    } | null = null;
    const latest = this.#repository.latestMain(sessionId);
    if (latest) {
      const request = latest.requests.at(-1)!;
      const snapshot = latest.context;
      const config = session.runtimeConfig;
      const modelId = config.apiModelConfigId;
      const selected = modelId ? this.#dependencies.models.get(modelId) : null;
      const stale = !selected || selected.modelId !== request.modelId ||
        selected.providerId !== request.provider ||
        (snapshot !== undefined && snapshot.apiModelConfigId !== modelId);
      latestContext = {
        inputTokens: request.usage?.inputTokens ?? null,
        cacheReadTokens: request.usage?.cacheReadTokens ?? null,
        contextWindowTokens: snapshot?.contextWindowTokens ?? null,
        maxContextTokens: request.effectiveInputLimit ?? latest.legacyMaxInputTokens ?? null,
        modelId: request.modelId, stale,
        ...(latest.legacyMaxInputTokens ? { legacyLimit: true as const } : {}),
        ...(snapshot?.requestId === request.requestId ? { contextComposition: snapshot.contextComposition } : {}),
      };
    }
    return { ...usage, latestContext, ...(budgetFailure ? { budgetFailure } : {}) };
  }

  getContextHistory(sessionId: string, tipId: string, includeCurrentTurn = false) {
    const { entries, summary, scanMessages, runId } = this.#repository.contextHistory(sessionId, tipId, includeCurrentTurn);
    return { runId, scanMessages, entries: entries.map(toSessionEntry), summary: summary ? toSessionEntry(summary) : null };
  }

  getHistory(sessionId: string): SessionEntry[] {
    const session = this.require(sessionId);
    return session.tipEntryId === null ? [] : this.#repository.contextEntries(sessionId, session.tipEntryId).map(toSessionEntry);
  }

  getState(sessionId: string): JsonObject | null {
    return this.#repository.getState(identifier.parse(sessionId));
  }

  setState(sessionId: string, value: JsonObject): JsonObject {
    this.#assertStateWrite(identifier.parse(sessionId));
    return this.#repository.setState(identifier.parse(sessionId), value);
  }

  latestRunId(sessionId: string) {
    return this.#repository.latestRunId(identifier.parse(sessionId));
  }

  previousRunState(sessionId: string, runId: string) {
    return this.#repository.previousRunState(sessionId, runId);
  }

  saveCompletedRunState(sessionId: string, runId: string, values: JsonValue[]) {
    this.#repository.setRunState(sessionId, runId, values);
  }

  getRunState(sessionId: string, runId: string) {
    return this.#repository.getRunState(identifier.parse(sessionId), identifier.parse(runId));
  }

  setRunState(sessionId: string, runId: string, value: JsonValue[] | null) {
    this.#assertStateWrite(identifier.parse(sessionId));
    this.#repository.setRunState(sessionId, identifier.parse(runId), value);
  }

  require(id: string): Session {
    const session = this.get(id);
    if (!session) throw new AppError('SESSION_NOT_FOUND');
    return session;
  }

  #requireEntry(sessionId: string, entryId: string): SessionEntry {
    const entry = this.getEntry(sessionId, entryId);
    if (!entry) throw new AppError('ENTRY_NOT_FOUND');
    return entry;
  }
}

export type SessionReader = Pick<SessionService, 'get' | 'require' | 'getState' | 'getEntry' | 'latestRunId' | 'getRunState'>;
