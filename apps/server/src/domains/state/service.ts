import type { JsonObject, JsonValue } from '../../infrastructure/database/connection.js';
import { isDeepStrictEqual } from 'node:util';
import { AppError } from '../../platform/errors.js';
import type { SessionReader } from '../sessions/index.js';
import type { WorldReader } from '../worlds/index.js';
import { statePathParts, validateStateJson } from '@sillyrealms/sdk/state-validation';
import { parseStatePath, prepareStatePatch, readSnapshotPath } from './patch.js';
import { prepareSessionState } from './initial.js';
import type { StateQueryRow, StateUpdate, StateEvent } from './types.js';

export type StateViews = Record<'global' | 'session', JsonObject>;
export type {
  PreparedStatePatch, StateQueryRow, StateUpdate, StateWriteResult, StateEvent,
} from './types.js';
export type { StateDefinition, StateDiagnostic, StateSchema, StateScope, StateValidationCode } from '@sillyrealms/sdk/state-validation';
export { StateValidationError } from '@sillyrealms/sdk/state-validation';

function identifier(value: string): string {
  if (typeof value !== 'string' || !value.trim() || value !== value.trim()) throw new AppError('INVALID_STATE_OWNER');
  return value;
}

/** Read-only scope access and field preparation; owners persist their columns. */
export class StateService {
  readonly #worlds: WorldReader;
  readonly #sessions: SessionReader;

  constructor({ worlds, sessions }: { worlds: WorldReader; sessions: SessionReader }) {
    this.#worlds = worlds;
    this.#sessions = sessions;
  }

  prepareSessionState(definition: JsonValue | null) {
    return prepareSessionState(definition);
  }

  getGlobal(worldId: string): JsonObject | null {
    return this.#worlds.getState(identifier(worldId));
  }

  requireGlobal(worldId: string): JsonObject {
    const snapshot = this.getGlobal(worldId);
    if (snapshot === null) throw new AppError('WORLD_NOT_FOUND');
    return snapshot;
  }

  getSession(sessionId: string): JsonObject | null {
    return this.#sessions.getState(identifier(sessionId));
  }

  requireSession(sessionId: string): JsonObject {
    const snapshot = this.getSession(sessionId);
    if (snapshot === null) throw new AppError('SESSION_NOT_FOUND');
    return snapshot;
  }

  /** Describe an effective change without publishing; empty path replaces the whole scope. */
  describeChange(scope: StateEvent['data']['scope'], before: JsonObject, after: JsonObject, path = ''): StateEvent | null {
    const parts = path === '' ? [] : parseStatePath(path, scope);
    const read = (snapshot: JsonObject) => readSnapshotPath(snapshot, parts, () => {
      throw new AppError('INVALID_REQUEST', '状态路径与容器类型不匹配');
    });
    const previous = read(before), next = read(after);
    if (isDeepStrictEqual(previous, next)) return null;
    // A missing value cannot be represented as JSON; replacement also communicates deletion.
    return { event: 'state.changed', data: { scope, path: next === undefined ? '' : path, value: structuredClone(next === undefined ? after : next) } };
  }

  selectPaths(values: JsonObject, paths?: readonly string[]): StateQueryRow[] {
    if (paths?.length === 0) return [];
    if (paths === undefined) return Object.entries(values).map(([path, value]) => ({ path, value }));
    return paths.map(path => {
      const parts = statePathParts(path);
      if (!parts) throw new AppError('INVALID_REQUEST', '查询路径无效');
      const value = readSnapshotPath(values, parts, () => {
        throw new AppError('INVALID_REQUEST', '查询路径与容器类型不匹配');
      });
      return value === undefined ? { path } : { path, value };
    });
  }

  prepareObjectPatch(scope: 'global' | 'session', snapshot: JsonObject, definition: JsonValue | null, update: StateUpdate) {
    return prepareStatePatch(snapshot, definition, scope, update);
  }

  getViews(input: { worldId: string; sessionId: string }): StateViews {
    const global = this.requireGlobal(input.worldId), session = this.requireSession(input.sessionId);
    try {
      validateStateJson(global, 0, 'global');
      validateStateJson(session, 0, 'session');
      return structuredClone({ global, session });
    } catch { throw new AppError('INVALID_NARRATIVE_STATE'); }
  }

}
