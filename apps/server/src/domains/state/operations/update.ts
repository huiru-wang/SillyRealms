import type { RuntimeCache } from '../../../infrastructure/cache/index.js';
import { AppError, ERRORS } from '../../../platform/errors.js';
import type { EventHub } from '../../../infrastructure/events/event-hub.js';
import type { TransactionRunner } from '../../../infrastructure/database/transaction.js';
import type { SessionService } from '../../sessions/index.js';
import {
  StateValidationError, type StateService, type StateQueryRow, type StateUpdate, type StateWriteResult,
} from '../service.js';
import type { WorldService } from '../../worlds/index.js';

type Dependencies = {
  cache: RuntimeCache;
  worlds: Pick<WorldService, 'require' | 'setState'>;
  sessions: Pick<SessionService, 'setState' | 'latestRunId' | 'setRunState' | 'listIdsByWorld' | 'require'>;
  state: Pick<StateService, 'requireGlobal' | 'requireSession' | 'requireRun' | 'selectPaths' | 'prepareObjectPatch' | 'prepareRunPatch' | 'describeChange'>;
  transaction: TransactionRunner;
  events: EventHub;
};
export type StateTarget =
  | { scope: 'global'; worldId: string }
  | { scope: 'session'; sessionId: string }
  | { scope: 'run'; sessionId: string; runId?: string };

type StateScope = StateTarget['scope'];

function writeFailure(scope: StateScope, path: string, error: unknown): StateWriteResult {
  const validation = error instanceof StateValidationError ? error : undefined;
  const application = error instanceof AppError ? error : undefined;
  const errorCode = validation?.code ?? application?.code ?? 'INTERNAL_ERROR';
  const { message, status } = ERRORS[errorCode];
  const detail = validation
    ? validation.scope + (validation.path ? '.' + validation.path : '')
    : application?.detail;
  return {
    path, scope, success: false, errorCode,
    errorMessage: detail && status < 500 ? message + '：' + detail : message,
    ...(validation ? {
      stateScope: validation.scope, statePath: validation.path,
      ...(validation.rulePath === undefined ? {} : { rulePath: validation.rulePath }),
    } : {}),
  };
}

export function createStateUsecase({ worlds, sessions, state, transaction, events, cache }: Dependencies) {
  type Owner = Exclude<StateTarget, { scope: 'run' }> | { scope: 'run'; sessionId: string; runId: string };
  function resolveOwner(target: StateTarget): Owner {
    if (target.scope !== 'run') return target;
    const runId = target.runId ?? sessions.latestRunId(target.sessionId);
    if (runId === undefined) throw new AppError('RUN_NOT_FOUND');
    return { ...target, runId };
  }

  function snapshot(target: Owner) {
    switch (target.scope) {
      case 'global': return state.requireGlobal(target.worldId);
      case 'session': return state.requireSession(target.sessionId);
      case 'run': return state.requireRun(target.sessionId, target.runId);
    }
  }

  function assertWrite(target: StateTarget) {
    if (target.scope === 'global') cache.assertGlobalStateWrite(target.worldId);
    else cache.assertStateWrite(target.sessionId, undefined, sessions.require(target.sessionId).worldId);
  }

  function writeField(target: Owner, update: StateUpdate) {
    const { scope } = target;
    if (scope === 'global') {
      const world = worlds.require(target.worldId);
      const patch = state.prepareObjectPatch(scope, world.state, world.stateDefinition, update);
      if (!patch.changed) return null;
      const saved = worlds.setState(target.worldId, patch.snapshot);
      return state.describeChange(scope, world.state, saved, update.path);
    }

    const session = sessions.require(target.sessionId);
    const definition = worlds.require(session.worldId).stateDefinition;
    if (scope === 'session') {
      const patch = state.prepareObjectPatch(scope, session.state, definition, update);
      if (!patch.changed) return null;
      const saved = sessions.setState(session.id, patch.snapshot);
      return state.describeChange(scope, session.state, saved, update.path);
    }

    const inherited = state.requireRun(session.id, target.runId);
    const patch = state.prepareRunPatch(inherited, definition, update);
    if (!patch.changed) return null;
    sessions.setRunState(session.id, target.runId, patch.snapshot);
    if (sessions.latestRunId(session.id) !== target.runId) return null;
    return { event: 'state.changed' as const, data: { scope, path: update.path, value: structuredClone(update.value) } };
  }

  return {
    query(target: StateTarget, paths?: readonly string[]): StateQueryRow[] {
      return state.selectPaths(snapshot(resolveOwner(target)), paths);
    },
    update(target: StateTarget, updates: readonly StateUpdate[]): StateWriteResult[] {
      assertWrite(target);
      const owner = resolveOwner(target);
      snapshot(owner); // Even an empty batch must address an existing target.
      return updates.map(update => {
        let committed;
        try {
          committed = transaction(() => {
            assertWrite(target);
            const event = writeField(owner, update);
            if (!event) return null;
            const sessionIds = target.scope === 'global' ? sessions.listIdsByWorld(target.worldId) : [target.sessionId];
            return { event, sessionIds };
          });
        } catch (error) {
          if (error instanceof AppError && error.code === 'STATE_WRITE_LOCKED') throw error;
          return writeFailure(target.scope, update.path, error);
        }
        if (committed) {
          for (const sessionId of committed.sessionIds) events.publish(sessionId, structuredClone(committed.event));
        }
        return { path: update.path, scope: target.scope, success: true, errorCode: null, errorMessage: '' };
      });
    },
  };
}

export type StateUsecase = ReturnType<typeof createStateUsecase>;
