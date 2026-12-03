import type { JsonObject, JsonValue } from '../../infrastructure/database/connection.js';
import { isDeepStrictEqual } from 'node:util';
import { AppError } from '../../errors.js';
import type { SessionReader } from '../sessions/service.js';
import type { WorldReader } from '../worlds/service.js';
import { statePathParts, validateStateJson } from '@sillyrealms/sdk/state-validation';
import { evaluateWhen, type StateViews } from './when.js';
import { parseStatePath, prepareStatePatch } from './patch.js';
import { runValues, replaceRunValue } from './snapshot.js';
import { prepareInitialSnapshots } from './initial.js';
import { prepareRunUpdates } from './run-updates.js';
import type { PreparedStatePatch, StateQueryRow, StateUpdate, StateEvent, PreparedRunUpdates } from './types.js';

export type { StateViews } from './when.js';
export type {
  PreparedStatePatch, StateQueryRow, StateUpdate, StateWriteResult, StateEvent,
  AcceptedRunUpdate, RunUpdateResult, PreparedRunUpdates,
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

  prepareInitialSnapshots(definition: JsonValue | null, overrides: unknown) {
    return prepareInitialSnapshots(definition, overrides);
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

  requireRun(sessionId: string, runId: string): JsonValue[] {
    const state = this.#sessions.getRunState(identifier(sessionId), identifier(runId));
    if (state === undefined) throw new AppError('RUN_NOT_FOUND');
    return state;
  }

  getCurrentRun(sessionId: string): JsonObject {
    const runId = this.#sessions.latestRunId(identifier(sessionId));
    return runValues(runId ? this.requireRun(sessionId, runId) : []);
  }

  /** Describe an effective change without publishing; empty path replaces the whole scope. */
  describeChange(scope: StateEvent['data']['scope'], before: JsonObject, after: JsonObject, path = ''): StateEvent | null {
    const read = (snapshot: JsonObject): JsonValue | undefined => {
      let value: JsonValue | undefined = snapshot;
      for (const key of path === '' ? [] : parseStatePath(path, scope)) {
        if (value === null || typeof value !== 'object' || Array.isArray(value) || !Object.hasOwn(value, key)) return undefined;
        value = value[key];
      }
      return value;
    };
    const previous = read(before), next = read(after);
    if (isDeepStrictEqual(previous, next)) return null;
    // A missing value cannot be represented as JSON; replacement also communicates deletion.
    return { event: 'state.changed', data: { scope, path: next === undefined ? '' : path, value: structuredClone(next === undefined ? after : next) } };
  }

  selectPaths(snapshot: JsonObject | JsonValue[] | null, paths?: readonly string[]): StateQueryRow[] {
    if (paths?.length === 0) return [];
    const values = Array.isArray(snapshot) || snapshot === null ? runValues(snapshot) : snapshot;
    if (paths === undefined) return Object.entries(values).map(([path, value]) => ({ path, value }));
    return paths.map(path => {
      const parts = statePathParts(path);
      if (!parts) throw new AppError('INVALID_REQUEST', '查询路径无效');
      let value: JsonValue = values;
      for (const part of parts) {
        if (Array.isArray(value)) throw new AppError('INVALID_REQUEST', '数组只能作为完整字段读取');
        if (value === null || typeof value !== 'object' || !Object.hasOwn(value, part)) return { path };
        value = value[part]!;
      }
      return { path, value };
    });
  }

  prepareObjectPatch(scope: 'global' | 'session', snapshot: JsonObject, definition: JsonValue | null, update: StateUpdate) {
    return prepareStatePatch(snapshot, definition, scope, update);
  }

  prepareRunPatch(inherited: JsonValue[] | null, definition: JsonValue | null, update: StateUpdate): PreparedStatePatch<JsonValue[] | null> {
    const root = parseStatePath(update.path, 'run')[0]!;
    const prepared = prepareStatePatch(runValues(inherited, root), definition, 'run', update);
    if (!prepared.changed) return { snapshot: inherited, changed: false };
    return { snapshot: replaceRunValue(inherited!, root, prepared.snapshot[root]!), changed: true };
  }

  /** Model-only run updates are computed per row; callers own admission, transactions and events. */
  prepareRunUpdates(input: {
    sessionId: string; runId: string; allowedRoots: readonly string[]; updates: readonly unknown[];
  }): PreparedRunUpdates {
    const session = this.#sessions.require(identifier(input.sessionId));
    const inherited = this.requireRun(session.id, identifier(input.runId));
    const world = this.#worlds.require(session.worldId);
    const prepared = prepareRunUpdates(inherited, world.stateDefinition, input.allowedRoots, input.updates);
    const change = prepared.changed
      ? this.describeChange('run', runValues(inherited), runValues(prepared.snapshot))
      : null;
    return { ...prepared, change };
  }

  /** Capture all three scopes for the selected run or the latest run. */
  getViews(input: { worldId: string; sessionId: string; runId?: string }): StateViews {
    const global = this.requireGlobal(input.worldId), session = this.requireSession(input.sessionId);
    const run = input.runId === undefined ? this.getCurrentRun(input.sessionId) : runValues(this.requireRun(input.sessionId, input.runId));
    try {
      validateStateJson(global); validateStateJson(session);
      for (const value of Object.values(run)) validateStateJson(value);
      return structuredClone({ global, session, run });
    } catch { throw new AppError('INVALID_NARRATIVE_STATE'); }
  }

  /** A bounded, read-only condition over the caller's captured views. */
  evaluateWhen(expression: string, views: StateViews): boolean {
    try { return evaluateWhen(expression, views); }
    catch { throw new AppError('INVALID_NARRATIVE_STATE'); }
  }
}
