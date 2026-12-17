import type { DatabaseSync } from 'node:sqlite';
import type { RuntimeCache, RunWritePermit } from '../../infrastructure/cache/index.js';
import { AppError } from '../../platform/errors.js';
import { ThreadRepository } from './repository.js';
import { identifier } from './schema.js';
import { narrativeStopReasonSchema } from '../../shared/turn-outcome.js';
import type { LoadedMaterial, SessionEntry, NarrativeStopReason } from './types.js';
import type { ExecutionStats, RunUsage } from '../../module/agent/usage.js';
import type { Checkpoint } from './run.js';
import type { JsonValue } from '../../platform/json.js';
import { projectTranscript, publicMessage } from './transcript.js';
import {
  runOptionsSchema,
  type decodeRun,
  type MessageInput,
  type RunOptions,
  type SummaryInput,
  type CompactionInput,
} from './run.js';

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

  create(id: string) {
    this.#repository.create(identifier.parse(id));
  }
  delete(id: string) {
    this.cache.assertSessionWrite(id);
    this.#repository.delete(id);
  }
  exists(id: string) {
    return this.#repository.exists(id);
  }
  tip(id: string) {
    return this.#repository.tip(id);
  }
  #assertRunWrite(id: string, runId: string, permit: RunWritePermit) {
    this.cache.assertSessionWrite(id, permit, permit.worldId);
    if (permit.runId !== runId) throw new AppError('SESSION_WRITE_LOCKED');
  }

  getEntry(sessionId: string, entryId: string): SessionEntry | null {
    return this.#repository.getEntry(identifier.parse(sessionId), identifier.parse(entryId));
  }

  createOpening(sessionId: string, runId: string, entry: MessageInput, agentId: string) {
    this.cache.assertSessionWrite(sessionId);
    return publicMessage(this.#repository.createRun(sessionId, runId, entry, 'assistant', agentId));
  }

  createRun(permit: RunWritePermit, text: string, agentId: string) {
    const { sessionId, runId } = permit;
    this.#assertRunWrite(sessionId, runId, permit);
    if (!text.trim() || text.length > 100_000) throw new AppError('INVALID_REQUEST');
    const entry = this.#repository.createPlayerRun(sessionId, runId, text, agentId);
    return { runId, userEntryId: entry.id, tipEntryId: entry.id, userMessage: publicMessage(entry) };
  }

  beginRun(sessionId: string, runId: string, user: MessageInput, permit: RunWritePermit) {
    this.#assertRunWrite(sessionId, runId, permit);
    return this.#repository.createRun(sessionId, runId, user, 'user', 'narrative');
  }

  appendSummary(sessionId: string, input: SummaryInput, permit?: RunWritePermit) {
    if (permit) this.#assertRunWrite(sessionId, input.runId, permit);
    else this.cache.assertSessionWrite(sessionId);
    return this.#repository.appendSummary(sessionId, input);
  }

  saveAssistant(permit: RunWritePermit, value: Parameters<ThreadRepository['saveAssistant']>[2]) {
    this.#assertRunWrite(permit.sessionId, permit.runId, permit);
    return this.#repository.saveAssistant(permit.sessionId, permit.runId, value);
  }

  appendToolResult(
    permit: RunWritePermit,
    message: Parameters<ThreadRepository['appendToolResult']>[2],
    meta: Parameters<ThreadRepository['appendToolResult']>[3],
  ) {
    this.#assertRunWrite(permit.sessionId, permit.runId, permit);
    return this.#repository.appendToolResult(permit.sessionId, permit.runId, message, meta);
  }

  appendMaterials(permit: RunWritePermit, materials: readonly LoadedMaterial[]) {
    this.#assertRunWrite(permit.sessionId, permit.runId, permit);
    return this.#repository.appendMaterials(permit.sessionId, permit.runId, materials);
  }

  saveCompaction(permit: RunWritePermit, input: Omit<CompactionInput, 'runId'>) {
    this.#assertRunWrite(permit.sessionId, permit.runId, permit);
    return this.#repository.appendSummary(permit.sessionId, { ...input, runId: permit.runId });
  }

  settleRun(permit: RunWritePermit, reason: NarrativeStopReason | null, stats: ExecutionStats, onCommit?: () => void) {
    this.#assertRunWrite(permit.sessionId, permit.runId, permit);
    return this.#repository.finishRun(
      permit.sessionId,
      permit.runId,
      narrativeStopReasonSchema.nullable().parse(reason),
      stats,
      onCommit,
    );
  }

  markStopping(sessionId: string, runId: string) {
    this.#repository.markStopping(sessionId, runId);
  }

  recoverInterruptedRuns() {
    this.#repository.recoverInterruptedRuns();
  }

  listRuns(sessionId: string, options: RunOptions = {}) {
    const { selected, entries, ...page } = this.#repository.readRuns(
      identifier.parse(sessionId),
      runOptionsSchema.parse(options),
    );
    const byRun = new Map<string, SessionEntry[]>(selected.map((run) => [run.id, []]));
    for (const entry of entries) byRun.get(entry.runId)!.push(entry);
    return { ...page, items: selected.map((run) => projectRun(run, byRun.get(run.id)!)) };
  }

  getRun(sessionId: string, id: string) {
    const { run, entries } = this.#repository.readRun(sessionId, identifier.parse(id));
    return projectRun(run, entries);
  }

  recordedUsage(id: string) {
    return this.#repository.usage(id);
  }
  latestMain(id: string) {
    return this.#repository.latestMain(id);
  }
  budgetFailure(id: string) {
    return this.#repository.budgetFailure(id);
  }
  getContext(id: string) {
    return this.#repository.latestCompleted(id);
  }
  source(id: string, runId: string) {
    return this.#repository.source(id, runId);
  }
  range(id: string, from: string, through: string) {
    return this.#repository.range(id, from, through);
  }
  locate(runId: string) {
    return this.#repository.locate(runId);
  }
  page(options: RunOptions, allowed?: string[]) {
    const limit = options.limit ?? 5;
    const rows = this.#repository.page(options.beforeSeq ?? Number.MAX_SAFE_INTEGER, limit + 1, allowed);
    return { items: rows.slice(0, limit), nextSeq: rows.length > limit ? rows[limit - 1]!.seq : null };
  }
  progress(permit: RunWritePermit, usage: RunUsage, checkpoint?: Checkpoint) {
    this.#assertRunWrite(permit.sessionId, permit.runId, permit);
    this.#repository.progress(permit.sessionId, permit.runId, usage, checkpoint);
  }
  getContextHistory(id: string, tip: string, strategyKey?: string) {
    return this.#repository.contextHistory(id, tip, strategyKey);
  }
  getHistory(id: string) {
    const tip = this.tip(id);
    return tip ? this.#repository.contextEntries(id, tip) : [];
  }
  data(runId: string, namespace: string, key: string) {
    return this.#repository.data(runId, identifier.parse(namespace), identifier.parse(key));
  }
  changeData(runId: string, namespace: string, key: string, value: JsonValue | undefined, version?: number) {
    return this.#repository.changeData(runId, identifier.parse(namespace), identifier.parse(key), value, version);
  }
}
export type ThreadLifecycle = Pick<
  ThreadService,
  'create' | 'delete' | 'tip' | 'createOpening'
>;
