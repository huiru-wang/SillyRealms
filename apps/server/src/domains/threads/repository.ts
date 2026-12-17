import { isDeepStrictEqual } from 'node:util';
import type { AssistantMessage, ToolResultMessage } from '@earendil-works/pi-ai';
import type { ToolView } from '@sillyrealms/sdk/tool-contract';
import { acceptedCalls, decodeKind, type PartialDisplay, type ToolMeta } from './entry.js';
import { projectTranscript, publicMessage, finishedTool } from './transcript.js';
import { randomUUID } from 'node:crypto';

import { transaction } from '../../infrastructure/database/transaction.js';
import type { DatabaseSync } from 'node:sqlite';
import { identifier } from './schema.js';
import { AppError } from '../../platform/errors.js';
import { encodeJson, type JsonObject, type JsonValue } from '../../infrastructure/database/connection.js';
import type { SessionEntry, LoadedMaterial, NarrativeStopReason } from './types.js';
import { decodeRun, type MessageInput, type RunOptions, type SummaryInput, type CompactionInput } from './run.js';

import { addUsage, decodeUsage, type RunUsage, type ExecutionStats } from '../../module/agent/usage.js';
import type { Checkpoint } from './run.js';
const runColumns = `id, thread_id, agent_id, seq, status, stop_reason, created_at, finished_at, usage,
  json_extract(context_checkpoint_json,'$.diagnostics.budgetFailure') AS budget_failure`;

function decodeEntry(row: Record<string, unknown>): SessionEntry {
  const timestamp = Number(row.timestamp);
  const kind = decodeKind(
    {
      type: row.type,
      role: row.role,
      status: row.status,
      payload: JSON.parse(String(row.payload)),
      extData: JSON.parse(String(row.ext_data)),
    },
    timestamp,
  );
  return {
    ...kind,
    timestamp,
    id: String(row.id),
    threadId: row.thread_id === null ? null : String(row.thread_id),
    parentId: row.parent_id === null ? null : String(row.parent_id),
    runId: String(row.run_id),
    seq: Number(row.seq),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

export class ThreadRepository {
  constructor(readonly db: DatabaseSync) {}

  create(id: string) {
    const now = Date.now();
    this.db.prepare('INSERT INTO threads(id,created_at,updated_at) VALUES(?,?,?)').run(id, now, now);
  }

  exists(id: string) {
    return !!this.db.prepare('SELECT 1 FROM threads WHERE id=?').get(id);
  }

  delete(id: string) {
    this.db.prepare('DELETE FROM threads WHERE id=?').run(id);
  }

  tip(id: string): string | null {
    if (id.startsWith('@run:'))
      return (
        (this.db.prepare('SELECT id FROM entries WHERE scope_id=? ORDER BY seq DESC LIMIT 1').get(id)?.id as string) ??
        null
      );
    const row = this.db.prepare('SELECT tip_entry_id FROM threads WHERE id=?').get(id);
    if (!row) throw new AppError('SESSION_NOT_FOUND');
    return row.tip_entry_id as string | null;
  }

  getEntry(scopeId: string, entryId: string): SessionEntry | null {
    const row = this.db.prepare('SELECT * FROM entries WHERE scope_id=? AND id=?').get(scopeId, entryId);
    return row ? decodeEntry(row) : null;
  }

  /** Check the expected predecessor and advance the tip with the insertion in one transaction. */
  #appendEntry(
    scopeId: string,
    value: MessageInput & {
      runId: string;
      extData?: JsonObject;
      status: SessionEntry['status'];
      type: SessionEntry['type'];
      role: SessionEntry['role'];
    },
  ): SessionEntry {
    identifier.parse(value.id);
    const payload = encodeJson(value.payload, 'object'),
      ext = encodeJson(value.extData ?? {}, 'object');
    return transaction(this.db, () => {
      const tip = this.tip(scopeId);
      const parent = value.parentId;
      if (parent !== tip) throw new AppError('TIP_CONFLICT');
      const latest = this.db
        .prepare('SELECT id,seq FROM entries WHERE scope_id=? ORDER BY seq DESC LIMIT 1')
        .get(scopeId);
      if (parent !== (latest?.id ?? null)) throw new AppError('INVALID_PARENT_CHAIN');
      const seq = Number(latest?.seq ?? 0) + 1;
      const now = Date.now();
      this.db
        .prepare(
          'INSERT INTO entries(id,thread_id,parent_id,run_id,seq,type,role,timestamp,payload,ext_data,status,created_at,updated_at) ' +
            'VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
        )
        .run(
          value.id,
          scopeId.startsWith('@run:') ? null : scopeId,
          parent,
          value.runId,
          seq,
          value.type,
          value.role,
          value.timestamp,
          payload,
          ext,
          value.status,
          now,
          now,
        );
      this.db.prepare('UPDATE threads SET tip_entry_id=?,updated_at=? WHERE id=?').run(value.id, now, scopeId);
      return this.#requireEntry(scopeId, value.id);
    });
  }

  contextEntries(scopeId: string, tipId: string): SessionEntry[] {
    return this.db
      .prepare(
        'SELECT * FROM entries WHERE scope_id=? AND seq <= ' +
          '(SELECT seq FROM entries WHERE scope_id=? AND id=?) ORDER BY seq',
      )
      .all(scopeId, scopeId, tipId)
      .map(decodeEntry);
  }

  contextHistory(scopeId: string, tipId: string, strategyKey?: string) {
    const tip = this.#requireEntry(scopeId, tipId);
    const compacted = this.db
      .prepare(
        "SELECT * FROM entries WHERE scope_id=? AND seq<=? AND type='compaction' " +
          "AND json_type(ext_data,'$.firstKeptEntryId')='text' ORDER BY seq DESC LIMIT 1",
      )
      .get(scopeId, tip.seq);
    const summary = compacted ? decodeEntry(compacted) : null;
    if (summary && summary.type !== 'compaction') throw new AppError('INVALID_NARRATIVE_HISTORY');
    let floor = summary ? this.#requireEntry(scopeId, String(summary.extData.firstKeptEntryId)).seq : 0;
    const adopted =
      strategyKey &&
      this.db
        .prepare(
          `SELECT json_extract(context_checkpoint_json,'$.window') AS boundary
      FROM runs WHERE thread_id=? AND seq<(SELECT seq FROM runs WHERE id=?) AND json_type(context_checkpoint_json,'$.window')='object'
      ORDER BY seq DESC LIMIT 1`,
        )
        .get(scopeId, tip.runId);
    const window =
      adopted && adopted.boundary ? (JSON.parse(String(adopted.boundary)) as Checkpoint['window']) : undefined;
    const boundary =
      window && window.strategyKey === strategyKey && window.compactionId === summary?.id && window.firstKeptEntryId
        ? this.getEntry(scopeId, window.firstKeptEntryId)
        : null;
    const upper = boundary && window && this.getEntry(scopeId, window.throughEntryId);
    const useWindow =
      boundary &&
      upper &&
      boundary.seq >= floor &&
      boundary.seq <= upper.seq &&
      upper.seq < tip.seq &&
      boundary.role !== 'toolResult' &&
      boundary.type !== 'compaction';
    if (useWindow) floor = boundary.seq;
    const entries = this.db
      .prepare(
        "SELECT * FROM entries WHERE scope_id=? AND seq BETWEEN ? AND ? AND type IN ('message','material') ORDER BY seq",
      )
      .all(scopeId, floor, tip.seq)
      .map(decodeEntry);
    const retainedId = useWindow ? window?.retainedInputEntryId : summary?.extData.retainedInputEntryId;
    if (typeof retainedId === 'string') {
      const input = this.#requireEntry(scopeId, retainedId);
      if (
        input.type !== 'message' ||
        input.role !== 'user' ||
        input.seq >= floor ||
        (!useWindow && input.runId !== summary?.runId)
      )
        throw new AppError('INVALID_NARRATIVE_HISTORY');
      if (input.seq < floor) entries.unshift(input);
    }
    // Keyword selection has a fixed Run window independent of the adopted prompt checkpoint.
    const scanMessages = this.db
      .prepare(
        `
      SELECT * FROM entries INDEXED BY idx_entries_run
      WHERE scope_id=? AND seq<=? AND type='message' AND role IN ('user','assistant')
        AND run_id IN (SELECT id FROM runs WHERE scope_id=? AND seq<=
          (SELECT seq FROM runs WHERE scope_id=? AND id=?) ORDER BY seq DESC LIMIT 2)
      ORDER BY seq
    `,
      )
      .all(scopeId, tip.seq, scopeId, scopeId, tip.runId)
      .map((row) => publicMessage(decodeEntry(row)).content);
    return {
      entries,
      summary,
      scanMessages,
      runId: tip.runId,
      window: {
        firstKeptEntryId: useWindow ? boundary.id : (summary?.extData.firstKeptEntryId as string | undefined),
        retainedInputEntryId: retainedId as string | undefined,
        compactionId: summary?.id,
      },
    };
  }

  createRun(scopeId: string, runId: string, entry: MessageInput, role: 'user' | 'assistant', agentId: string) {
    return transaction(this.db, () => {
      identifier.parse(runId);
      const opening = role === 'assistant';
      if (opening && entry.parentId !== null) throw new AppError('INVALID_REQUEST');
      if (this.#activeId(scopeId)) throw new AppError('RUN_ALREADY_ACTIVE');
      const threadId = scopeId === '@run:' + runId ? null : scopeId;
      this.db
        .prepare('INSERT INTO runs(id,thread_id,status,created_at,finished_at,agent_id) VALUES(?,?,?,?,?,?)')
        .run(
          runId,
          threadId,
          opening ? 'completed' : 'running',
          entry.timestamp,
          opening ? entry.timestamp : null,
          agentId,
        );
      return this.#appendEntry(scopeId, { ...entry, runId, type: 'message', role, status: 'complete' });
    });
  }

  createPlayerRun(scopeId: string, runId: string, text: string, agentId: string) {
    return transaction(this.db, () => {
      const parentId = this.tip(scopeId);
      const timestamp = Date.now(),
        id = randomUUID();
      return this.createRun(
        scopeId,
        runId,
        {
          id,
          timestamp,
          parentId,
          payload: { message: { role: 'user', content: text, timestamp } },
        },
        'user',
        agentId,
      );
    });
  }

  appendSummary(scopeId: string, input: SummaryInput | CompactionInput) {
    return transaction(this.db, () => {
      const parent = this.#requireEntry(scopeId, input.parentId);
      if (parent.runId !== input.runId) throw new AppError('TIP_CONFLICT');
      this.requireRun(scopeId, input.runId);
      if (!input.text.trim()) throw new AppError('INVALID_REQUEST');
      let extData: JsonObject;
      if ('firstKeptEntryId' in input) {
        const kept = this.#requireEntry(scopeId, input.firstKeptEntryId);
        if (kept.seq > parent.seq || kept.type === 'compaction' || kept.role === 'toolResult')
          throw new AppError('INVALID_NARRATIVE_HISTORY');
        extData = { firstKeptEntryId: kept.id, tokensBefore: input.tokensBefore };
        if (input.retainedInputEntryId) {
          const user = this.#requireEntry(scopeId, input.retainedInputEntryId);
          if (user.type !== 'message' || user.role !== 'user' || user.seq >= kept.seq || user.runId !== input.runId)
            throw new AppError('INVALID_NARRATIVE_HISTORY');
          extData.retainedInputEntryId = user.id;
        }
      } else {
        const covered = this.getEntry(scopeId, input.coveredThroughEntryId);
        if (!/^[a-f0-9]{64}$/.test(input.sourceHash) || covered?.type !== 'message')
          throw new AppError('INVALID_REQUEST');
        extData = {
          summary: {
            coveredThroughEntryId: input.coveredThroughEntryId,
            sourceHash: input.sourceHash,
            ...(input.previousSummaryEntryId ? { previousSummaryEntryId: input.previousSummaryEntryId } : {}),
          },
        };
      }
      const entry = this.#appendEntry(scopeId, {
        id: input.id,
        runId: input.runId,
        parentId: input.parentId,
        timestamp: Date.now(),
        type: 'compaction',
        role: null,
        status: null,
        payload: { summary: input.text },
        extData,
      });
      return entry;
    });
  }

  appendMaterials(scopeId: string, runId: string, materials: readonly LoadedMaterial[]) {
    return transaction(this.db, () => {
      let parentId = this.tip(scopeId);
      return materials.map((material) => {
        parentId = this.#appendEntry(scopeId, {
          id: randomUUID(),
          parentId,
          runId,
          timestamp: Date.now(),
          type: 'material',
          role: null,
          status: null,
          payload: { text: material.text, details: [{ kind: material.kind, id: material.id }] },
        }).id;
        return parentId;
      });
    });
  }

  saveAssistant(
    scopeId: string,
    runId: string,
    value: {
      id: string;
      parentId?: string | null;
      message: AssistantMessage;
      status: 'streaming' | 'complete' | 'partial';
      partialDisplay?: PartialDisplay;
      invalidCalls?: true;
    },
  ) {
    const { id, message, status, partialDisplay, invalidCalls } = value;
    const payload = encodeJson({ message }, 'object', { omitUndefinedProperties: true });
    const extData = { ...(partialDisplay && { partialDisplay }), ...(invalidCalls && { invalidCalls }) };
    return transaction(this.db, () => {
      const tip = this.tip(scopeId);
      if (this.#activeId(scopeId) !== runId) throw new AppError('MESSAGE_PERSIST_FAILED');
      if (id !== tip) {
        return this.#appendEntry(scopeId, {
          id,
          runId,
          type: 'message',
          role: 'assistant',
          status,
          parentId: value.parentId === undefined ? tip : value.parentId,
          timestamp: message.timestamp,
          payload: JSON.parse(payload),
          extData,
        });
      }
      const changed = this.db
        .prepare(
          'UPDATE entries SET timestamp=?,payload=?,ext_data=?,status=?,updated_at=? ' +
            "WHERE scope_id=? AND run_id=? AND id=? AND type='message' AND role='assistant' AND status='streaming'",
        )
        .run(message.timestamp, payload, encodeJson(extData), status, Date.now(), scopeId, runId, id);
      if (!changed.changes) throw new AppError('MESSAGE_PERSIST_FAILED');
      return this.#requireEntry(scopeId, id);
    });
  }

  appendToolResult(scopeId: string, runId: string, message: ToolResultMessage, meta: ToolMeta) {
    const payload = JSON.parse(encodeJson({ message }, 'object', { omitUndefinedProperties: true })) as JsonObject;
    return transaction(this.db, () => {
      const assistant = this.#requireEntry(scopeId, meta.assistantEntryId);
      if (assistant.role !== 'assistant' || assistant.runId !== runId) throw new AppError('INVALID_NARRATIVE_HISTORY');
      const call = acceptedCalls(assistant)[meta.order];
      if (!call || call.id !== message.toolCallId || call.name !== message.toolName)
        throw new AppError('INVALID_NARRATIVE_HISTORY');
      const existing = this.db
        .prepare(
          "SELECT * FROM entries WHERE scope_id=? AND run_id=? AND type='message' AND role='toolResult' " +
            "AND json_extract(ext_data,'$.tool.assistantEntryId')=? AND json_extract(payload,'$.message.toolCallId')=?",
        )
        .get(scopeId, runId, assistant.id, call.id);
      if (existing) {
        const saved = decodeEntry(existing);
        if (!isDeepStrictEqual(saved.payload, payload) || !isDeepStrictEqual(saved.extData, { tool: meta }))
          throw new AppError('MESSAGE_PERSIST_FAILED');
        return { id: saved.id, inserted: false };
      }
      if (this.#activeId(scopeId) !== runId) throw new AppError('MESSAGE_PERSIST_FAILED');
      const tip = this.tip(scopeId);
      const parent = tip && this.#requireEntry(scopeId, tip);
      if (
        !parent ||
        (meta.order === 0
          ? parent.id !== assistant.id
          : parent.role !== 'toolResult' ||
            parent.extData.tool.assistantEntryId !== assistant.id ||
            parent.extData.tool.order !== meta.order - 1)
      )
        throw new AppError('TIP_CONFLICT');
      const id = randomUUID();
      this.#appendEntry(scopeId, {
        id,
        runId,
        parentId: tip,
        timestamp: message.timestamp,
        type: 'message',
        role: 'toolResult',
        status: null,
        payload,
        extData: { tool: meta },
      });
      return { id, inserted: true };
    });
  }

  /** Only close missing results after Pi has stopped, or during exclusive startup recovery. */
  #closeTranscript(scopeId: string, runId: string) {
    this.db
      .prepare(
        "UPDATE entries SET status='partial',ext_data=?,updated_at=? " +
          "WHERE scope_id=? AND run_id=? AND status='streaming'",
      )
      .run(encodeJson({ unfinalized: true }), Date.now(), scopeId, runId);
    const entries = this.#runMessages(scopeId, [runId]);
    const { messages, tools } = projectTranscript(entries);
    const interrupted: ToolView[] = [];
    for (const view of tools) {
      if (view.status !== 'running') continue;
      const assistant = entries.find((row) => row.id === view.assistantEntryId);
      if (assistant?.role !== 'assistant') throw new AppError('INVALID_NARRATIVE_HISTORY');
      const call = acceptedCalls(assistant)[view.order]!;
      const meta: ToolMeta = {
        assistantEntryId: assistant.id,
        order: view.order,
        source: 'interruption',
        status: 'interrupted',
        display: { label: view.label, summary: '已中断' },
      };
      const saved = this.appendToolResult(
        scopeId,
        runId,
        {
          role: 'toolResult',
          toolCallId: call.id,
          toolName: call.name,
          timestamp: Date.now(),
          isError: true,
          details: [],
          content: [{ type: 'text', text: 'Tool execution interrupted; no committed result.' }],
        },
        meta,
      );
      interrupted.push(finishedTool(view, saved.id, meta));
    }
    return { savedMessageIds: messages.map((m) => m.id), interrupted };
  }

  progress(scopeId: string, runId: string, usage: RunUsage, checkpoint?: Checkpoint) {
    const saved = this.db
      .prepare(
        `UPDATE runs SET usage=?,context_checkpoint_json=coalesce(?,context_checkpoint_json)
      WHERE scope_id=? AND id=? AND status IN ('running','stopping')`,
      )
      .run(encodeJson(usage), checkpoint ? JSON.stringify(checkpoint) : null, scopeId, runId);
    if (!saved.changes) throw new AppError('RUN_NOT_FOUND');
  }

  finishRun(
    scopeId: string,
    runId: string,
    reason: NarrativeStopReason | null,
    stats: ExecutionStats | null,
    onCommit?: () => void,
  ) {
    return transaction(this.db, () => {
      const run = this.requireRun(scopeId, runId);
      if (run.finishedAt !== null) throw new AppError('RUN_NOT_FOUND');
      const transcript = this.#closeTranscript(scopeId, runId);
      if (transcript.interrupted.length) reason ??= 'model_output_invalid';
      const usage = stats?.usage ?? { ...run.usage, complete: false };
      const diagnostics =
        stats && (stats.latest || stats.budgetFailure)
          ? JSON.stringify({ latest: stats.latest, budgetFailure: stats.budgetFailure })
          : null;
      const result = this.db
        .prepare(
          `UPDATE runs SET status=?, stop_reason=?, usage=?, finished_at=?,
        context_checkpoint_json=CASE WHEN ? IS NULL THEN context_checkpoint_json
          ELSE json_set(coalesce(context_checkpoint_json,'{}'),'$.diagnostics',json(?)) END
        WHERE scope_id=? AND id=? AND status IN ('running','stopping')`,
        )
        .run(
          reason ? 'stopped' : 'completed',
          reason,
          encodeJson(usage),
          Date.now(),
          diagnostics,
          diagnostics,
          scopeId,
          runId,
        );
      if (result.changes !== 1) throw new AppError('RUN_NOT_FOUND');
      if (run.threadId) {
        const sum = addUsage(this.usage(run.threadId), usage);
        this.db
          .prepare('UPDATE threads SET usage=?,updated_at=? WHERE id=?')
          .run(encodeJson(sum), Date.now(), run.threadId);
      }
      onCommit?.();
      return { stopReason: reason, usage, tipEntryId: this.tip(scopeId), ...transcript };
    });
  }
  markStopping(scopeId: string, runId: string) {
    if (
      !this.db
        .prepare("UPDATE runs SET status='stopping' WHERE scope_id=? AND id=? AND status IN ('running','stopping')")
        .run(scopeId, runId).changes
    )
      throw new AppError('RUN_NOT_FOUND');
  }

  recoverInterruptedRuns() {
    transaction(this.db, () => {
      for (const run of this.db
        .prepare("SELECT scope_id,id,status FROM runs WHERE status IN ('running','stopping')")
        .all())
        this.finishRun(
          String(run.scope_id),
          String(run.id),
          run.status === 'stopping' ? 'cancelled' : 'server_shutdown',
          null,
        );
    });
  }

  requireRun(scopeId: string, runId: string) {
    const row = this.db.prepare(`SELECT ${runColumns} FROM runs WHERE scope_id=? AND id=?`).get(scopeId, runId);
    if (!row) throw new AppError('RUN_NOT_FOUND');
    return decodeRun(row);
  }

  #activeId(scopeId: string) {
    const row = this.db
      .prepare("SELECT id FROM runs WHERE scope_id=? AND status IN ('running','stopping')")
      .get(scopeId);
    return row ? String(row.id) : null;
  }

  #runMessages(scopeId: string, runIds: string[]) {
    if (!runIds.length) return [];
    const placeholders = runIds.map(() => '?').join(',');
    return this.db
      .prepare(
        "SELECT * FROM entries WHERE scope_id=? AND type='message' AND run_id IN (" +
          placeholders +
          ') ORDER BY run_id,seq',
      )
      .all(scopeId, ...runIds)
      .map(decodeEntry);
  }

  readRun(scopeId: string, runId: string) {
    return transaction(this.db, () => {
      const run = this.requireRun(scopeId, runId);
      return { run, entries: this.#runMessages(scopeId, [runId]) };
    });
  }

  readRuns(scopeId: string, options: RunOptions) {
    return transaction(this.db, () => {
      const session = this.db.prepare('SELECT tip_entry_id FROM threads WHERE id=?').get(scopeId);
      if (!session) throw new AppError('SESSION_NOT_FOUND');
      const limit = options.limit ?? 5;
      const rows = this.db
        .prepare(`SELECT ${runColumns} FROM runs WHERE thread_id=? AND seq<? ORDER BY seq DESC LIMIT ?`)
        .all(scopeId, options.beforeSeq ?? Number.MAX_SAFE_INTEGER, limit + 1);
      const selected = rows.slice(0, limit).map(decodeRun);
      const hasMore = rows.length > limit;
      return {
        selected,
        entries: this.#runMessages(
          scopeId,
          selected.map((run) => run.id),
        ),
        tipEntryId: session.tip_entry_id === null ? null : String(session.tip_entry_id),
        activeRunId: this.#activeId(scopeId),
        hasMore,
        nextSeq: hasMore ? selected.at(-1)!.seq : null,
      };
    });
  }

  usage(id: string) {
    const row = this.db.prepare('SELECT usage FROM threads WHERE id=?').get(id);
    if (!row) throw new AppError('SESSION_NOT_FOUND');
    return decodeUsage(row.usage);
  }

  latestMain(id: string): ExecutionStats['latest'] {
    const row = this.db
      .prepare(
        `SELECT json_extract(context_checkpoint_json,'$.diagnostics.latest') AS ctx
      FROM runs WHERE thread_id=? AND ctx IS NOT NULL ORDER BY seq DESC LIMIT 1`,
      )
      .get(id);
    if (row) return JSON.parse(String(row.ctx));
  }

  budgetFailure(id: string): ExecutionStats['budgetFailure'] {
    const row = this.db
      .prepare(
        `SELECT json_extract(context_checkpoint_json,'$.diagnostics.budgetFailure') AS failure
      FROM runs WHERE thread_id=? ORDER BY seq DESC LIMIT 1`,
      )
      .get(id);
    if (row?.failure) return JSON.parse(String(row.failure));
  }

  latestCompleted(id: string) {
    const row = this.db
      .prepare("SELECT id FROM runs WHERE thread_id=? AND status='completed' ORDER BY seq DESC LIMIT 1")
      .get(id);
    if (!row) throw new AppError('CONTEXT_UNAVAILABLE');
    return { threadId: id, runId: String(row.id) };
  }

  source(threadId: string, runId: string) {
    const run = this.db
      .prepare(`SELECT context_checkpoint_json FROM runs WHERE id=? AND thread_id=? AND status='completed'`)
      .get(runId, threadId);
    const reply = this.db
      .prepare(
        `SELECT * FROM entries WHERE scope_id=? AND run_id=? AND role='assistant'
      AND status='complete' ORDER BY seq DESC LIMIT 1`,
      )
      .get(threadId, runId);
    if (!run || !reply) throw new AppError('CONTEXT_UNAVAILABLE');
    const checkpoint: Checkpoint | undefined = run.context_checkpoint_json
      ? JSON.parse(String(run.context_checkpoint_json))
      : undefined;
    return { reply: decodeEntry(reply), parts: checkpoint?.parts ?? [] };
  }

  range(id: string, from: string, through: string) {
    return this.db
      .prepare(
        `SELECT * FROM entries WHERE thread_id=? AND seq BETWEEN
      (SELECT seq FROM entries WHERE thread_id=? AND id=?) AND (SELECT seq FROM entries WHERE thread_id=? AND id=?)
      AND type IN ('material','message') ORDER BY seq`,
      )
      .all(id, id, from, id, through)
      .map(decodeEntry);
  }

  locate(runId: string) {
    const row = this.db.prepare('SELECT scope_id,thread_id FROM runs WHERE id=?').get(runId);
    if (!row) throw new AppError('RUN_NOT_FOUND');
    return { scopeId: String(row.scope_id), threadId: row.thread_id as string | null };
  }

  page(beforeSeq: number, limit: number, allowed?: string[]) {
    const filter = allowed ? ' AND (thread_id IS NULL OR thread_id IN (SELECT value FROM json_each(?)))' : '';
    return this.db
      .prepare(`SELECT ${runColumns} FROM runs WHERE seq<?${filter} ORDER BY seq DESC LIMIT ?`)
      .all(beforeSeq, ...(allowed ? [JSON.stringify(allowed)] : []), limit)
      .map(decodeRun);
  }

  data(runId: string, namespace: string, key: string) {
    const row = this.db
      .prepare('SELECT value,version FROM run_data WHERE run_id=? AND namespace=? AND key=?')
      .get(runId, namespace, key);
    return row ? { key, value: JSON.parse(String(row.value)) as JsonValue, version: Number(row.version) } : null;
  }

  changeData(runId: string, namespace: string, key: string, value: JsonValue | undefined, version?: number) {
    return transaction(this.db, () => {
      const current = this.data(runId, namespace, key);
      if (version !== undefined && version !== (current?.version ?? 0)) throw new AppError('REFERENCE_CONFLICT');
      if (value === undefined) {
        const result = this.db
          .prepare('DELETE FROM run_data WHERE run_id=? AND namespace=? AND key=?')
          .run(runId, namespace, key);
        return { deleted: result.changes === 1 };
      }
      const now = Date.now();
      this.db
        .prepare(
          `INSERT INTO run_data(run_id,namespace,key,value,created_at,updated_at) VALUES(?,?,?,?,?,?)
        ON CONFLICT(run_id,namespace,key) DO UPDATE SET value=excluded.value,version=version+1,updated_at=excluded.updated_at`,
        )
        .run(runId, namespace, key, encodeJson(value), now, now);
      return this.data(runId, namespace, key)!;
    });
  }

  #requireEntry(scopeId: string, entryId: string): SessionEntry {
    const row = this.getEntry(scopeId, entryId);
    if (!row) throw new AppError('ENTRY_NOT_FOUND');
    return row;
  }
}
