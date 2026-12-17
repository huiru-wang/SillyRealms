import type { AgentReader } from '../agent/index.js';
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { JsonObject } from '../../infrastructure/database/connection.js';
import type { RuntimeCache, RunWritePermit } from '../../infrastructure/cache/index.js';
import { AppError } from '../../platform/errors.js';
import type { ModelThinkingReader, ModelReader } from '../models/index.js';
import type { ThreadLifecycle, MessageInput } from '../threads/index.js';
import type { WorldReader } from '../worlds/index.js';
import { SessionRepository, type SessionRow } from './repository.js';
import {
  createSessionSchema,
  identifier,
  sessionGroupPageSchema,
  sessionListSchema,
  updateSessionSchema,
} from './schema.js';
import type {
  CreateSessionInput,
  SessionListOptions,
  SessionGroupOptions,
  WorldSessionGroup,
  SessionPage,
  Session,
  UpdateSessionInput,
} from './types.js';
export type {
  CreateSessionInput,
  SessionListOptions,
  SessionGroupOptions,
  WorldSessionGroup,
  SessionPage,
  Session,
  UpdateSessionInput,
} from './types.js';
import type { RunMessage, SessionEntry, RunUsage, RunOptions } from '../threads/index.js';
export type { RunMessage, SessionEntry, RunUsage, RunOptions, MessageInput };
export type { NarrativeStopReason } from '../../shared/turn-outcome.js';
export { createSessionSchema, sessionGroupPosition } from './schema.js';

type Dependencies = {
  worlds: WorldReader;
  agents: AgentReader;
  threads: ThreadLifecycle;
  models: ModelReader;
  catalog: ModelThinkingReader;
  cache: RuntimeCache;
};

function configuration(row: SessionRow) {
  return {
    id: row.id,
    worldId: row.world_id,
    runtimeConfig: row.runtime_config,
    userCharacterId: row.user_character_id,

    title: row.title,
    state: row.state,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toSession(row: SessionRow, threads: ThreadLifecycle): Session {
  return { ...configuration(row), tipEntryId: threads.tip({ sessionId: row.id, threadId: 'main' }) };
}

/** Public session operations. Cross-module checks use services; persistence stays private. */
export class SessionService {
  readonly #repository: SessionRepository;
  readonly #dependencies: Dependencies;

  constructor(db: DatabaseSync, dependencies: Dependencies) {
    this.#repository = new SessionRepository(db);
    this.#dependencies = dependencies;
  }

  configuration(id: string) {
    const row = this.#repository.get(identifier.parse(id));
    if (!row) throw new AppError('SESSION_NOT_FOUND');
    return configuration(row);
  }
  countByAgentId(id: string) {
    return this.#repository.countByAgentId(id);
  }

  usesModel(id: string): boolean {
    return this.#repository.usesModel(id);
  }

  exists(id: string): boolean {
    return this.#repository.exists(identifier.parse(id));
  }

  get(id: string): Session | null {
    const row = this.#repository.get(identifier.parse(id));
    return row ? toSession(row, this.#dependencies.threads) : null;
  }

  #assertSessionWrite(id: string, permit?: RunWritePermit): void {
    this.#dependencies.cache.assertSessionWrite(id, permit, this.get(id)?.worldId);
  }

  #assertStateWrite(id: string, permit?: RunWritePermit): void {
    this.#dependencies.cache.assertStateWrite(id, permit, this.get(id)?.worldId);
  }

  create(input: CreateSessionInput): Session {
    const value = createSessionSchema.parse(input);
    this.#dependencies.cache.assertWorldWrite(value.worldId);
    if (value.id !== undefined) this.#assertSessionWrite(value.id);
    const world = this.#dependencies.worlds.require(value.worldId);
    if (
      !world.characters.some(
        (character) =>
          character &&
          typeof character === 'object' &&
          !Array.isArray(character) &&
          character.id === value.userCharacterId &&
          character.user_selectable === true,
      )
    ) {
      throw new AppError('INVALID_SESSION_CHARACTER');
    }
    const config = value.runtimeConfig;
    this.#dependencies.agents.require(config.agentId);
    this.#validateConfigReferences(config);
    return this.#repository.atomic(() => {
      const id = value.id ?? randomUUID();
      const row = this.#repository.create({ ...value, id });
      this.#dependencies.threads.createMain(id);
      return toSession(row, this.#dependencies.threads);
    });
  }

  #withTips(rows: SessionRow[]): Session[] {
    const tips = this.#dependencies.threads.mainTips(rows.map((row) => row.id));
    return rows.map((row) => ({ ...configuration(row), tipEntryId: tips.get(row.id) ?? null }));
  }

  list(options: SessionListOptions = {}): Session[] {
    return this.#withTips(this.#repository.list(sessionListSchema.parse(options)));
  }

  listPage(options: SessionListOptions = {}): SessionPage {
    const page = this.#repository.listPage(sessionListSchema.parse(options));
    return { items: this.#withTips(page.items), hasMore: page.hasMore };
  }

  listIds(): string[] {
    return this.#repository.listIds();
  }

  listWorldGroups(options: SessionGroupOptions, visibleIds?: readonly string[]) {
    const page = this.#repository.listWorldGroups(sessionGroupPageSchema.parse(options), visibleIds);
    const byWorld = new Map<string, WorldSessionGroup['sessions']>(page.worldIds.map((id) => [id, []]));
    for (const row of page.rows) {
      byWorld.get(String(row.world_id))!.push({
        id: String(row.id),
        title: row.title === null ? null : String(row.title),
        updatedAt: Number(row.updated_at),
      });
    }
    const items = Array.from(byWorld, ([worldId, sessions]) => ({
      worldId,
      lastSessionUpdatedAt: sessions[0]!.updatedAt,
      sessionCount: sessions.length,
      sessions,
    }));
    return { items, hasMore: page.hasMore };
  }

  countByWorldIds(worldIds: readonly string[]): Record<string, number> {
    return this.#repository.countByWorldIds([...new Set(worldIds.map((id) => identifier.parse(id)))]);
  }

  listIdsByWorld(worldId: string): string[] {
    return this.#repository.listIdsByWorld(identifier.parse(worldId));
  }

  update(id: string, input: UpdateSessionInput): Session {
    this.#assertSessionWrite(identifier.parse(id));
    const patch = updateSessionSchema.parse(input);
    const current = this.require(id);
    if (patch.onlyIfModelUnset && current.runtimeConfig.apiModelConfigId !== null) return current;
    if (
      patch.expectedModelConfigId !== undefined &&
      patch.expectedModelConfigId !== current.runtimeConfig.apiModelConfigId
    )
      throw new AppError('REFERENCE_CONFLICT');
    if (patch.runtimeConfig?.agentId) this.#dependencies.agents.require(patch.runtimeConfig.agentId);
    if (patch.runtimeConfig)
      this.#validateConfigReferences({
        ...patch.runtimeConfig,
        apiModelConfigId: patch.runtimeConfig.thinkingLevel
          ? patch.expectedModelConfigId
          : patch.runtimeConfig.apiModelConfigId,
      });
    return toSession(this.#repository.update(id, patch), this.#dependencies.threads);
  }

  #validateConfigReferences(config: Partial<Session['runtimeConfig']>) {
    if (config.apiModelConfigId) {
      const model = this.#dependencies.models.require(config.apiModelConfigId, 'text-generation');
      if (
        config.thinkingLevel &&
        !this.#dependencies.catalog.thinkingLevels(model.providerId, model.modelId).includes(config.thinkingLevel)
      )
        throw new AppError('MODEL_CAPABILITY_UNSUPPORTED');
    } else if (config.thinkingLevel) throw new AppError('MODEL_CAPABILITY_UNSUPPORTED');
  }

  delete(id: string): boolean {
    this.#assertSessionWrite(identifier.parse(id));
    if (this.#dependencies.threads.hasUnsettledRun(id)) throw new AppError('SESSION_WRITE_LOCKED');
    return this.#repository.delete(id);
  }

  touch(id: string) {
    this.#repository.touch(id);
  }

  createOpening(id: string, runId: string, entry: MessageInput) {
    this.#assertSessionWrite(id);
    return this.#dependencies.threads.createOpening(id, runId, entry, this.require(id).runtimeConfig.agentId);
  }

  getState(sessionId: string): JsonObject | null {
    return this.#repository.getState(identifier.parse(sessionId));
  }

  setState(sessionId: string, value: JsonObject): JsonObject {
    this.#assertStateWrite(identifier.parse(sessionId));
    return this.#repository.setState(identifier.parse(sessionId), value);
  }

  require(id: string): Session {
    const session = this.get(id);
    if (!session) throw new AppError('SESSION_NOT_FOUND');
    return session;
  }
}
export type SessionReader = Pick<SessionService, 'get' | 'require' | 'getState'>;
