import { transaction } from '../../infrastructure/database/transaction.js';
import type { DatabaseSync } from 'node:sqlite';
import { runtimeConfigSchema } from './schema.js';
import { AppError } from '../../platform/errors.js';
import { encodeJson, type JsonObject } from '../../infrastructure/database/connection.js';
import type {
  CreateSessionInput,
  SessionRuntimeConfig,
  SessionGroupOptions,
  SessionListOptions,
  UpdateSessionInput,
} from './types.js';
export type SessionRow = {
  id: string;
  world_id: string;
  runtime_config: SessionRuntimeConfig;
  user_character_id: string;
  title: string | null;
  state: JsonObject;
  created_at: number;
  updated_at: number;
};
function encodeConfig(config: SessionRuntimeConfig) {
  return encodeJson(
    {
      agent_id: config.agentId,
      opening_id: config.openingId,
      api_model_config_id: config.apiModelConfigId,
      thinking_level: config.thinkingLevel,
      font_size: config.fontSize,
    },
    'object',
  );
}

function decodeSession(row: Record<string, unknown>): SessionRow {
  const config = JSON.parse(String(row.runtime_config));
  return {
    id: String(row.id),
    world_id: String(row.world_id),
    user_character_id: String(row.user_character_id),
    runtime_config: runtimeConfigSchema.parse({
      agentId: config.agent_id,
      openingId: config.opening_id,
      apiModelConfigId: config.api_model_config_id,
      thinkingLevel: config.thinking_level ?? null,
      fontSize: config.font_size,
    }),
    title: row.title === null ? null : String(row.title),
    state: JSON.parse(String(row.state)) as JsonObject,
    created_at: Number(row.created_at),
    updated_at: Number(row.updated_at),
  };
}

const sessionColumns = 'id,world_id,runtime_config,user_character_id,title,state,created_at,updated_at';

/** Module-private persistence for sessions. */
export class SessionRepository {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  atomic<T>(work: () => T) {
    return transaction(this.#db, () => ({ value: work() })).value;
  }
  usesModel(id: string): boolean {
    return !!this.#db.prepare('SELECT 1 FROM sessions WHERE model_ref=? LIMIT 1').get(id);
  }

  countByAgentId(id: string) {
    return Number(
      this.#db.prepare("SELECT count(*) AS n FROM sessions WHERE json_extract(runtime_config,'$.agent_id')=?").get(id)
        ?.n,
    );
  }

  exists(id: string): boolean {
    return this.#db.prepare('SELECT 1 FROM sessions WHERE id=?').get(id) !== undefined;
  }

  get(id: string): SessionRow | null {
    const row = this.#db.prepare('SELECT ' + sessionColumns + ' FROM sessions WHERE id=?').get(id);
    return row ? decodeSession(row) : null;
  }

  create(value: CreateSessionInput & { id: string; runtimeConfig: SessionRuntimeConfig }): SessionRow {
    const state = encodeJson(value.state ?? {}, 'object');
    const now = Date.now();
    this.#db
      .prepare(
        'INSERT INTO sessions(id,world_id,runtime_config,user_character_id,title,state,created_at,updated_at) ' +
          'VALUES(?,?,?,?,?,?,?,?)',
      )
      .run(
        value.id,
        value.worldId,
        encodeConfig(value.runtimeConfig),
        value.userCharacterId,
        value.title ?? null,
        state,
        now,
        now,
      );
    return this.#requireSession(value.id);
  }

  list(options: SessionListOptions & { limit: number }): SessionRow[] {
    const clauses: string[] = [],
      values: (string | number)[] = [];
    if (options.worldId !== undefined) {
      clauses.push('world_id=?');
      values.push(options.worldId);
    }
    if (options.before !== undefined) {
      clauses.push('(updated_at<? OR (updated_at=? AND id<?))');
      values.push(options.before.updatedAt, options.before.updatedAt, options.before.id);
    }
    const where = clauses.length ? ' WHERE ' + clauses.join(' AND ') : '';
    return this.#db
      .prepare('SELECT ' + sessionColumns + ' FROM sessions' + where + ' ORDER BY updated_at DESC,id DESC LIMIT ?')
      .all(...values, options.limit)
      .map(decodeSession);
  }

  listPage(options: SessionListOptions & { limit: number }): { items: SessionRow[]; hasMore: boolean } {
    const rows = this.list({ ...options, limit: options.limit + 1 });
    return { items: rows.slice(0, options.limit), hasMore: rows.length > options.limit };
  }

  listIds(): string[] {
    return this.#db
      .prepare('SELECT id FROM sessions')
      .all()
      .map((row) => String(row.id));
  }

  listWorldGroups({ limit, before }: SessionGroupOptions, visibleIds?: readonly string[]) {
    const access = visibleIds === undefined ? '' : 'id IN (SELECT value FROM json_each(?))';
    const ids = visibleIds === undefined ? [] : [JSON.stringify(visibleIds)];
    return transaction(this.#db, () => {
      const groups = this.#db
        .prepare(
          'SELECT world_id, MAX(updated_at) AS latest FROM sessions ' +
            (access ? 'WHERE ' + access + ' ' : '') +
            'GROUP BY world_id ' +
            (before ? 'HAVING (MAX(updated_at), world_id) < (?, ?) ' : '') +
            'ORDER BY latest DESC, world_id DESC LIMIT ?',
        )
        .all(...ids, ...(before ? [before.lastSessionUpdatedAt, before.worldId] : []), limit + 1);
      const worldIds = groups.slice(0, limit).map((row) => String(row.world_id));
      const rows = worldIds.length
        ? this.#db
            .prepare(
              'SELECT world_id, id, title, updated_at FROM sessions WHERE world_id IN (SELECT value FROM json_each(?)) ' +
                (access ? 'AND ' + access + ' ' : '') +
                'ORDER BY world_id DESC, updated_at DESC, id DESC',
            )
            .all(JSON.stringify(worldIds), ...ids)
        : [];
      return { worldIds, rows, hasMore: groups.length > limit };
    });
  }

  listIdsByWorld(worldId: string): string[] {
    return this.#db
      .prepare('SELECT id FROM sessions WHERE world_id=? ORDER BY id')
      .all(worldId)
      .map((row) => String(row.id));
  }

  countByWorldIds(worldIds: readonly string[]): Record<string, number> {
    const result = Object.fromEntries(worldIds.map((id) => [id, 0]));
    for (let offset = 0; offset < worldIds.length; offset += 500) {
      const batch = worldIds.slice(offset, offset + 500);
      const placeholders = batch.map(() => '?').join(',');
      const rows = this.#db
        .prepare(
          'SELECT world_id,count(*) AS count FROM sessions WHERE world_id IN (' + placeholders + ') GROUP BY world_id',
        )
        .all(...batch);
      for (const row of rows) result[String(row.world_id)] = Number(row.count);
    }
    return result;
  }

  update(id: string, patch: UpdateSessionInput): SessionRow {
    return transaction(this.#db, () => {
      const current = this.#requireSession(id);
      if (patch.expectedAgentId !== undefined && patch.expectedAgentId !== current.runtime_config.agentId)
        throw new AppError('REFERENCE_CONFLICT');
      if (
        patch.expectedModelConfigId !== undefined &&
        current.runtime_config.apiModelConfigId !== patch.expectedModelConfigId
      )
        throw new AppError('REFERENCE_CONFLICT');
      if (patch.onlyIfModelUnset && current.runtime_config.apiModelConfigId !== null) return current;
      if (!Object.values(patch).some((value) => value !== undefined)) return current;
      const config = runtimeConfigSchema.parse({ ...current.runtime_config, ...patch.runtimeConfig });
      if (config.apiModelConfigId !== current.runtime_config.apiModelConfigId) config.thinkingLevel = null;
      this.#db
        .prepare('UPDATE sessions SET runtime_config=?,title=?,updated_at=? WHERE id=?')
        .run(encodeConfig(config), patch.title === undefined ? current.title : patch.title, Date.now(), id);
      return this.#requireSession(id);
    });
  }

  delete(id: string): boolean {
    return transaction(this.#db, () => {
      return this.#db.prepare('DELETE FROM sessions WHERE id=?').run(id).changes > 0;
    });
  }

  touch(id: string) {
    this.#db.prepare('UPDATE sessions SET updated_at=? WHERE id=?').run(Date.now(), id);
  }

  getState(sessionId: string): JsonObject | null {
    const row = this.#db.prepare('SELECT state FROM sessions WHERE id=?').get(sessionId);
    return row ? (JSON.parse(String(row.state)) as JsonObject) : null;
  }

  setState(sessionId: string, value: JsonObject): JsonObject {
    const state = encodeJson(value, 'object');
    const result = this.#db
      .prepare('UPDATE sessions SET state=?,updated_at=? WHERE id=?')
      .run(state, Date.now(), sessionId);
    if (!result.changes) throw new AppError('SESSION_NOT_FOUND');
    return JSON.parse(state) as JsonObject;
  }

  #requireSession(id: string): SessionRow {
    const row = this.get(id);
    if (!row) throw new AppError('SESSION_NOT_FOUND');
    return row;
  }
}
