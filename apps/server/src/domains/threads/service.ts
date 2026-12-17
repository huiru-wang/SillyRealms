import type { DatabaseSync } from 'node:sqlite';
import type { RuntimeCache, ExecutionPermit, RunWritePermit } from '../../infrastructure/cache/index.js';
import { AppError } from '../../platform/errors.js';
import { ThreadRepository } from './repository.js';
import { identifier } from './schema.js';
import { narrativeStopReasonSchema } from '../../shared/turn-outcome.js';
import type { LoadedMaterial, SessionEntry, ThreadRef, NarrativeStopReason } from './types.js';
import type { UsageReport, RunUsage } from '../../shared/usage.js';
import type { Checkpoint } from './run.js';
import type { JsonValue } from '../../platform/json.js';
import { projectTranscript, publicMessage } from './transcript.js';
import { runOptionsSchema, type decodeRun, type MessageInput, type RunOptions, type CompactionInput } from './run.js';

function projectRun(run: ReturnType<typeof decodeRun>, entries: SessionEntry[]) {
  const { messages, tools } = projectTranscript(entries);
  if (run.finishedAt !== null && tools.some((t) => t.status === 'running'))
    throw new AppError('INVALID_NARRATIVE_HISTORY');
  return {
    id: run.id,
    status: run.status,
    stopReason: run.stopReason,
    threadId: run.threadId,
    agentId: run.agentId,
    ...(run.budgetFailure ? { budgetFailure: run.budgetFailure } : {}),
    createdAt: run.createdAt,
    finishedAt: run.finishedAt,
    usage: run.usage,
    messages,
    tools,
  };
}

export class ThreadService {
  readonly #repository: ThreadRepository;
  constructor(
    db: DatabaseSync,
    private readonly cache: RuntimeCache,
  ) {
    this.#repository = new ThreadRepository(db);
  }

  createMain(sessionId: string) {
    this.#repository.create({ sessionId, threadId: 'main' });
  }
  create(target: ThreadRef) {
    if (target.threadId === 'main') throw new AppError('INVALID_REQUEST');
    identifier.parse(target.threadId);
    this.#repository.create(target);
    return { id: target.threadId };
  }
  list(sessionId: string, limit: number, before?: { createdAt: number; id: string }) {
    return this.#repository.list(sessionId, limit, before);
  }
  delete(target: ThreadRef) {
    if (target.threadId === 'main') throw new AppError('INVALID_REQUEST');
    if (this.cache.hasExecution(target)) throw new AppError('RUN_ALREADY_ACTIVE');
    this.#repository.delete(target);
    return { deleted: true };
  }
  exists(target: ThreadRef) {
    return this.#repository.exists(target);
  }
  require(target: ThreadRef) {
    if (!this.exists(target))
      throw new AppError(target.threadId === 'main' ? 'INVALID_NARRATIVE_HISTORY' : 'THREAD_NOT_FOUND');
    return { id: target.threadId };
  }
  mainTips(sessionIds: string[]) {
    return this.#repository.mainTips(sessionIds);
  }
  tip(target: ThreadRef) {
    return this.#repository.tip(target);
  }
  hasUnsettledRun(sessionId: string) {
    return this.#repository.hasUnsettledRun(sessionId);
  }
  assertAvailable(target: ThreadRef) {
    this.require(target);
    if (this.cache.hasExecution(target) || this.#repository.activeId(target)) throw new AppError('RUN_ALREADY_ACTIVE');
  }
  acquire<T extends ExecutionPermit>(owner: T): Readonly<T> {
    this.assertAvailable(owner);
    return this.cache.acquireRun(owner);
  }
  release(permit: ExecutionPermit) {
    this.cache.releaseRun(permit);
  }
  #assertRunWrite(permit: RunWritePermit) {
    this.cache.assertSessionWrite(permit.sessionId, permit, permit.worldId);
    if (!permit.runId) throw new AppError('SESSION_WRITE_LOCKED');
  }
  getEntry(target: ThreadRef, entryId: string) {
    return this.#repository.getEntry(target, identifier.parse(entryId));
  }
  createOpening(sessionId: string, runId: string, entry: MessageInput, agentId: string) {
    this.cache.assertSessionWrite(sessionId);
    return publicMessage(
      this.#repository.createRun({ sessionId, threadId: 'main' }, runId, entry, 'assistant', agentId).message,
    );
  }
  createRun(
    permit: RunWritePermit,
    text: string,
    agentId: string,
    materials: readonly LoadedMaterial[],
    expectedTip: string | null,
  ) {
    this.#assertRunWrite(permit);
    if (!text.trim() || text.length > 100_000) throw new AppError('INVALID_REQUEST');
    const { runId, sessionId, threadId } = permit;
    const { message, materialIds } = this.#repository.createPlayerRun(
      permit,
      runId,
      text,
      agentId,
      materials,
      expectedTip,
    );
    return {
      runId,
      threadId,
      sessionId,
      userEntryId: message.id,
      tipEntryId: message.id,
      userMessage: publicMessage(message),
      materialIds,
    };
  }
  beginRun(permit: RunWritePermit, agentId: string, user: MessageInput) {
    this.#assertRunWrite(permit);
    return this.#repository.createRun(permit, permit.runId, user, 'user', identifier.parse(agentId)).message;
  }
  appendSummary(target: ThreadRef, input: CompactionInput) {
    this.cache.assertSessionWrite(target.sessionId);
    return this.#repository.appendSummary(target, input);
  }

  saveAssistant(permit: RunWritePermit, value: Parameters<ThreadRepository['saveAssistant']>[2]) {
    this.#assertRunWrite(permit);
    return this.#repository.saveAssistant(permit, permit.runId, value);
  }

  appendToolResult(
    permit: RunWritePermit,
    message: Parameters<ThreadRepository['appendToolResult']>[2],
    meta: Parameters<ThreadRepository['appendToolResult']>[3],
  ) {
    this.#assertRunWrite(permit);
    return this.#repository.appendToolResult(permit, permit.runId, message, meta);
  }

  saveCompaction(permit: RunWritePermit, input: Omit<CompactionInput, 'runId'>, usage: RunUsage) {
    this.#assertRunWrite(permit);
    return this.#repository.appendSummary(permit, { ...input, runId: permit.runId }, usage);
  }

  settleRun(permit: RunWritePermit, reason: NarrativeStopReason | null, stats: UsageReport, onCommit?: () => void) {
    this.#assertRunWrite(permit);
    return this.#repository.finishRun(
      permit,
      permit.runId,
      narrativeStopReasonSchema.nullable().parse(reason),
      stats,
      onCommit,
    );
  }

  markStopping(target: ThreadRef, runId: string) {
    this.#repository.markStopping(target, runId);
  }

  recoverInterruptedRuns() {
    this.#repository.recoverInterruptedRuns();
  }

  listRuns(target: ThreadRef, options: RunOptions = {}) {
    const { selected, entries, ...page } = this.#repository.readRuns(target, runOptionsSchema.parse(options));
    const byRun = new Map<string, SessionEntry[]>(selected.map((run) => [run.id, []]));
    for (const entry of entries) byRun.get(entry.runId)!.push(entry);
    return { ...page, items: selected.map((run) => projectRun(run, byRun.get(run.id)!)) };
  }

  getRun(target: ThreadRef, id: string) {
    const { run, entries } = this.#repository.readRun(target, identifier.parse(id));
    return projectRun(run, entries);
  }

  recordedUsage(target: ThreadRef) {
    return this.#repository.usage(target);
  }
  diagnostics(target: ThreadRef) {
    return this.#repository.diagnostics(target);
  }
  requireRun(target: ThreadRef, runId: string) {
    return this.#repository.requireRun(target, runId);
  }
  progress(permit: RunWritePermit, usage: RunUsage, checkpoint?: Checkpoint) {
    this.#assertRunWrite(permit);
    this.#repository.progress(permit, permit.runId, usage, checkpoint);
  }
  previewTip(target: ThreadRef) {
    this.require(target);
    return this.#repository.previewTip(target);
  }

  getContextHistory(target: ThreadRef, tip: string) {
    return this.#repository.contextHistory(target, tip);
  }
  getHistory(target: ThreadRef) {
    const tip = this.tip(target);
    return tip ? this.#repository.historyEntries(target, tip) : [];
  }
  runData(target: ThreadRef, runId: string) {
    this.requireRun(target, runId);
    return {
      get: (namespace: string, key: string) =>
        this.#repository.data(runId, identifier.parse(namespace), identifier.parse(key)),
      change: (namespace: string, key: string, value: JsonValue | undefined, version?: number) =>
        this.#repository.changeData(runId, identifier.parse(namespace), identifier.parse(key), value, version),
    };
  }
}
export type ThreadLifecycle = Pick<
  ThreadService,
  'createMain' | 'mainTips' | 'tip' | 'createOpening' | 'hasUnsettledRun'
>;
