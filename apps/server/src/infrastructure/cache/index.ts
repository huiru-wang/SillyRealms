import { AppError } from '../../platform/errors.js';

/** Identity-based capabilities remain inside the server process. */
export type ExecutionPermit = Readonly<{ sessionId: string; threadId: string; worldId: string }>;
export type RunWritePermit = ExecutionPermit & Readonly<{ runId: string }>;
function key(target: Pick<ExecutionPermit, 'sessionId' | 'threadId'>) {
  return JSON.stringify([target.sessionId, target.threadId]);
}
export type WorldUpdatePermit = Readonly<{ worldId: string }>;

/** Application-wide, single-process admission. No persisted or distributed locks. */
export class RuntimeCache {
  readonly #runs = new Map<string, ExecutionPermit>();
  readonly #worldUpdates = new Map<string, WorldUpdatePermit>();
  readonly #worldReadEpochs = new Map<string, number>();

  hasActiveRun(sessionId: string) {
    return [...this.#runs.values()].some((p) => p.sessionId === sessionId);
  }

  hasExecution(target: Pick<ExecutionPermit, 'sessionId' | 'threadId'>) {
    return this.#runs.has(key(target));
  }

  acquireRun<T extends ExecutionPermit>(owner: T): Readonly<T> {
    this.assertWorldWrite(owner.worldId);
    if (this.hasExecution(owner)) throw new AppError('RUN_ALREADY_ACTIVE');
    const permit = Object.freeze({ ...owner });
    this.#runs.set(key(owner), permit);
    return permit;
  }

  releaseRun(permit: ExecutionPermit): void {
    if (this.#runs.get(key(permit)) === permit) this.#runs.delete(key(permit));
  }

  assertWorldUpdateAvailable(worldId: string): void {
    if (this.#worldUpdates.has(worldId) || [...this.#runs.values()].some((run) => run.worldId === worldId)) {
      throw new AppError('WORLD_UPDATE_BUSY');
    }
  }

  acquireWorldUpdate(worldId: string): WorldUpdatePermit {
    this.assertWorldUpdateAvailable(worldId);
    const permit = Object.freeze({ worldId });
    this.#worldUpdates.set(worldId, permit);
    this.#worldReadEpochs.set(worldId, (this.#worldReadEpochs.get(worldId) ?? 0) + 1);
    return permit;
  }

  releaseWorldUpdate(permit: WorldUpdatePermit): void {
    if (this.#worldUpdates.get(permit.worldId) === permit) this.#worldUpdates.delete(permit.worldId);
  }

  captureWorldRead(worldId: string): number {
    this.assertWorldRead(worldId);
    return this.#worldReadEpochs.get(worldId) ?? 0;
  }

  assertWorldRead(worldId: string, expectedEpoch?: number): void {
    if (this.#worldUpdates.has(worldId)) throw new AppError('WORLD_UPDATE_IN_PROGRESS');
    if (expectedEpoch !== undefined && expectedEpoch !== (this.#worldReadEpochs.get(worldId) ?? 0)) {
      throw new AppError('WORLD_REVISION_CONFLICT');
    }
  }

  assertWorldWrite(worldId: string, permit?: WorldUpdatePermit): void {
    const owner = this.#worldUpdates.get(worldId);
    if (permit === undefined ? owner !== undefined : owner !== permit || permit.worldId !== worldId) {
      throw new AppError('WORLD_UPDATE_IN_PROGRESS');
    }
  }

  assertSessionWrite(sessionId: string, permit?: RunWritePermit, worldId?: string): void {
    if (worldId && this.#worldUpdates.has(worldId)) throw new AppError('SESSION_WRITE_LOCKED');
    this.#assertWrite(sessionId, permit, 'SESSION_WRITE_LOCKED');
  }

  assertStateWrite(sessionId: string, permit?: RunWritePermit, worldId?: string): void {
    if (worldId && this.#worldUpdates.has(worldId)) throw new AppError('STATE_WRITE_LOCKED');
    this.#assertWrite(sessionId, permit, 'STATE_WRITE_LOCKED');
  }

  assertGlobalStateWrite(worldId: string): void {
    if (this.#worldUpdates.has(worldId)) throw new AppError('STATE_WRITE_LOCKED');
    for (const permit of this.#runs.values()) {
      if (permit.worldId === worldId) throw new AppError('STATE_WRITE_LOCKED');
    }
  }

  #assertWrite(
    sessionId: string,
    permit: RunWritePermit | undefined,
    code: 'SESSION_WRITE_LOCKED' | 'STATE_WRITE_LOCKED',
  ): void {
    if (
      permit === undefined
        ? this.hasActiveRun(sessionId)
        : this.#runs.get(key(permit)) !== permit || permit.sessionId !== sessionId
    ) {
      throw new AppError(code);
    }
  }
}
