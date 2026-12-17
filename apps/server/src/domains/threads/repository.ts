import { excludedAssistant } from '../../shared/transcript.js';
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
import type { SessionEntry, ThreadRef, LoadedMaterial, NarrativeStopReason } from './types.js';
import { decodeRun, type MessageInput, type RunOptions, type CompactionInput } from './run.js';

import { emptyUsage, addUsage, encodeUsage, decodeUsage, type RunUsage, type UsageReport } from '../../shared/usage.js';
import { checkpointSchema, type Checkpoint } from './run.js';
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
    sessionId: String(row.session_id),
    threadId: String(row.thread_id),
    parentId: row.parent_id === null ? null : String(row.parent_id),
    runId: String(row.run_id),
    seq: Number(row.seq),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

function ids(target: ThreadRef): [string, string] {
  return [target.sessionId, target.threadId];
}

export class ThreadRepository {
  constructor(readonly db: DatabaseSync) {}

  create(target: ThreadRef) {
    const now = Date.now();
    const result = this.db
      .prepare(
        `INSERT INTO threads(session_id,id,usage,created_at,updated_at)
      VALUES(?,?,?,?,?) ON CONFLICT(session_id,id) DO NOTHING`,
      )
      .run(...ids(target), encodeUsage(emptyUsage()), now, now);
    if (!result.changes) throw new AppError('RESOURCE_CONFLICT');
  }

  list(sessionId: string, limit: number, before?: { createdAt: number; id: string }) {
    const boundary = before ? ' AND (created_at,id)<(?,?)' : '';
    const rows = this.db
      .prepare(
        'SELECT id,created_at FROM threads WHERE session_id=?' + boundary + ' ORDER BY created_at DESC,id DESC LIMIT ?',
      )
      .all(sessionId, ...(before ? [before.createdAt, before.id] : []), limit + 1);
    const items = rows.slice(0, limit).map((row) => ({ id: String(row.id) }));
    const last = rows.length > limit ? rows[limit - 1] : undefined;
    return { items, next: last ? { createdAt: Number(last.created_at), id: String(last.id) } : null };
  }

  exists(target: ThreadRef) {
    return !!this.db.prepare('SELECT 1 FROM threads WHERE session_id=? AND id=?').get(...ids(target));
  }

  delete(target: ThreadRef) {
    transaction(this.db, () => {
      if (this.activeId(target)) throw new AppError('RUN_ALREADY_ACTIVE');
      const result = this.db.prepare('DELETE FROM threads WHERE session_id=? AND id=?').run(...ids(target));
      if (!result.changes) throw new AppError('THREAD_NOT_FOUND');
    });
  }

  mainTips(sessionIds: string[]) {
    const tips = new Map<string, string | null>();
    if (!sessionIds.length) return tips;
    const rows = this.db
      .prepare(
        "SELECT session_id,tip_entry_id FROM threads WHERE id='main' AND session_id IN (" +
          sessionIds.map(() => '?').join(',') +
          ')',
      )
      .all(...sessionIds);
    for (const row of rows) tips.set(String(row.session_id), row.tip_entry_id as string | null);
    if (tips.size !== sessionIds.length) throw new AppError('INVALID_NARRATIVE_HISTORY');
    return tips;
  }

  tip(target: ThreadRef): string | null {
    const row = this.db.prepare('SELECT tip_entry_id FROM threads WHERE session_id=? AND id=?').get(...ids(target));
    if (!row) throw new AppError(target.threadId === 'main' ? 'INVALID_NARRATIVE_HISTORY' : 'THREAD_NOT_FOUND');
    return row.tip_entry_id as string | null;
  }

  previewTip(target: ThreadRef): string | null {
    const row = this.db
      .prepare(
        `SELECT id FROM entries WHERE session_id=? AND thread_id=? AND run_id=(
      SELECT id FROM runs WHERE session_id=? AND thread_id=? AND status IN ('completed','stopped')
      ORDER BY seq DESC LIMIT 1) ORDER BY seq DESC LIMIT 1`,
      )
      .get(...ids(target), ...ids(target));
    return row ? String(row.id) : null;
  }

  getEntry(target: ThreadRef, entryId: string): SessionEntry | null {
    const row = this.db
      .prepare('SELECT * FROM entries WHERE session_id=? AND thread_id=? AND id=?')
      .get(...ids(target), entryId);
    return row ? decodeEntry(row) : null;
  }

  /** Check the expected predecessor and advance the tip with the insertion in one transaction. */
  #appendEntry(
    target: ThreadRef,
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
      const tip = this.tip(target);
      const parent = value.parentId;
      if (parent !== tip) throw new AppError('TIP_CONFLICT');
      const latest = this.db
        .prepare('SELECT id,seq FROM entries WHERE session_id=? AND thread_id=? ORDER BY seq DESC LIMIT 1')
        .get(...ids(target));
      if (parent !== (latest?.id ?? null)) throw new AppError('INVALID_PARENT_CHAIN');
      const seq = Number(latest?.seq ?? 0) + 1;
      const now = Date.now();
      this.db
        .prepare(
          'INSERT INTO entries(id,session_id,thread_id,parent_id,run_id,seq,type,role,timestamp,payload,ext_data,status,created_at,updated_at) ' +
            'VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
        )
        .run(
          value.id,
          ...ids(target),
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
      this.db
        .prepare('UPDATE threads SET tip_entry_id=?,updated_at=? WHERE session_id=? AND id=?')
        .run(value.id, now, ...ids(target));
      return this.#requireEntry(target, value.id);
    });
  }

  historyEntries(target: ThreadRef, tipId: string): SessionEntry[] {
    return this.db
      .prepare(
        'SELECT * FROM entries WHERE session_id=? AND thread_id=? AND seq <= ' +
          '(SELECT seq FROM entries WHERE session_id=? AND thread_id=? AND id=?) ORDER BY seq',
      )
      .all(...ids(target), ...ids(target), tipId)
      .map(decodeEntry);
  }

  contextHistory(target: ThreadRef, tipId: string) {
    const tip = this.#requireEntry(target, tipId);
    const row = this.db
      .prepare(
        `SELECT * FROM entries WHERE session_id=? AND thread_id=? AND
       type='compaction' AND seq<=? ORDER BY seq DESC LIMIT 1`,
      )
      .get(...ids(target), tip.seq);
    const summary = row ? decodeEntry(row) : null;
    if (summary && summary.type !== 'compaction') throw new AppError('INVALID_NARRATIVE_HISTORY');
    let lower = 0;
    let retained: SessionEntry | undefined;
    if (summary) {
      const { firstKeptEntryId, coveredThroughEntryId, retainedInputEntryId } = summary.extData;
      const bound = this.#boundary(
        target,
        summary.seq - 1,
        coveredThroughEntryId,
        firstKeptEntryId,
        retainedInputEntryId,
      );
      lower = bound.lower;
      retained = bound.retained;
    }

    // Keyword matching always inspects the most recent two turns even if already summarized.
    const db = this.db;
    const scanMessages = () =>
      db
        .prepare(
          `
      SELECT * FROM entries INDEXED BY idx_entries_run
      WHERE session_id=? AND thread_id=? AND seq<=? AND type='message' AND role IN ('user','assistant')
        AND run_id IN (SELECT id FROM runs WHERE session_id=? AND thread_id=? AND seq<=
          (SELECT seq FROM runs WHERE session_id=? AND thread_id=? AND id=?) ORDER BY seq DESC LIMIT 2)
      ORDER BY seq`,
        )
        .all(...ids(target), tip.seq, ...ids(target), ...ids(target), tip.runId)
        .map((row) => publicMessage(decodeEntry(row)).content);

    function materialRefs() {
      const references = db.prepare(`
      SELECT DISTINCT json_extract(m.value,'$.kind') AS kind,json_extract(m.value,'$.id') AS id
      FROM entries AS e,json_each(CASE
        WHEN e.type='material' THEN json_extract(e.payload,'$.details')
        WHEN role='toolResult' AND json_extract(e.payload,'$.message.toolName')='read_materials'
          AND NOT json_extract(e.payload,'$.message.isError') THEN json_extract(e.payload,'$.message.details')
        END) AS m
      WHERE session_id=? AND thread_id=? AND seq BETWEEN ? AND ?
        AND (e.type='material' OR role='toolResult')`);
      const refs = references.all(...ids(target), lower, tip.seq);
      if (retained) {
        const first = db
          .prepare('SELECT min(seq) AS seq FROM entries WHERE session_id=? AND thread_id=? AND run_id=?')
          .get(...ids(target), retained.runId);
        refs.push(...references.all(...ids(target), Number(first?.seq), retained.seq));
      }
      return refs.map((r) => ({ kind: String(r.kind), id: String(r.id) }));
    }
    return {
      summary,
      get scanMessages() {
        return scanMessages();
      },
      get materials() {
        return materialRefs();
      },
      pages: this.#pages(target, lower, tip.seq, retained),
    };
  }

  #boundary(target: ThreadRef, upper: number, coveredId: string, keptId: string | null, retainedId?: string) {
    const covered = this.#requireEntry(target, coveredId);
    if (covered.seq > upper || covered.type !== 'message') throw new AppError('INVALID_NARRATIVE_HISTORY');
    if (
      covered.role === 'assistant' &&
      (excludedAssistant(covered) || acceptedCalls(covered).length || covered.status === 'streaming')
    )
      throw new AppError('INVALID_NARRATIVE_HISTORY');
    if (covered.role === 'toolResult') this.#assertBatchClosed(target, covered);
    // Context skips invalid assistant/tool batches. A summary cannot skip any other entry.
    let nextId: string | null = null;
    let lower = upper + 1;
    let excluded: string | undefined;
    const rows = this.db
      .prepare(
        `SELECT * FROM entries WHERE session_id=? AND thread_id=? AND seq>? AND seq<=?
      AND type!='compaction' ORDER BY seq`,
      )
      .iterate(...ids(target), covered.seq, upper);
    for (const row of rows) {
      const entry = decodeEntry(row);
      if (entry.role === 'assistant' && excludedAssistant(entry)) {
        excluded = entry.id;
        continue;
      }
      if (entry.role === 'toolResult') {
        if (excluded === entry.extData.tool.assistantEntryId) continue;
        throw new AppError('INVALID_NARRATIVE_HISTORY');
      }
      nextId = entry.id;
      lower = entry.seq;
      break;
    }
    if (nextId !== keptId) throw new AppError('INVALID_NARRATIVE_HISTORY');
    const retained = retainedId ? this.#requireEntry(target, retainedId) : undefined;
    if (
      retained &&
      (covered.role !== 'toolResult' ||
        retained.role !== 'user' ||
        retained.seq >= covered.seq ||
        retained.runId !== covered.runId)
    )
      throw new AppError('INVALID_NARRATIVE_HISTORY');
    return { lower, retained, covered };
  }

  #assertBatchClosed(target: ThreadRef, result: Extract<SessionEntry, { role: 'toolResult' }>) {
    const { assistantEntryId, order } = result.extData.tool;
    const assistant = this.#requireEntry(target, assistantEntryId);
    if (
      assistant.role !== 'assistant' ||
      assistant.runId !== result.runId ||
      assistant.seq >= result.seq ||
      excludedAssistant(assistant)
    )
      throw new AppError('INVALID_NARRATIVE_HISTORY');
    const calls = acceptedCalls(assistant);
    if (calls.length !== order + 1 || calls[order]?.id !== result.payload.message.toolCallId)
      throw new AppError('INVALID_NARRATIVE_HISTORY');
  }

  *#pages(target: ThreadRef, lower: number, upper: number, retained?: SessionEntry): Generator<SessionEntry[]> {
    if (retained) {
      const first = this.db
        .prepare(
          `SELECT min(seq) AS seq FROM entries WHERE session_id=? AND thread_id=?
        AND run_id=? AND seq<=? AND (type='material' OR role='user')`,
        )
        .get(...ids(target), retained.runId, retained.seq);
      yield* this.#pages(target, Number(first?.seq), retained.seq);
    }
    // Consume a bounded range in one SQLite call. Never keep a cursor open while awaiting a model.
    const sql = this.db.prepare(`SELECT * FROM entries WHERE session_id=? AND thread_id=?
      AND seq BETWEEN ? AND ? AND type IN ('message','material') ORDER BY seq LIMIT 64`);
    while (lower <= upper) {
      const page: SessionEntry[] = [];
      let bytes = 0;
      for (const row of sql.iterate(...ids(target), lower, upper)) {
        page.push(decodeEntry(row));
        bytes += Buffer.byteLength(String(row.payload));
        if (bytes >= 256 * 1024) break;
      }
      if (!page.length) break;
      lower = page.at(-1)!.seq + 1;
      yield page;
    }
  }

  createRun(
    target: ThreadRef,
    runId: string,
    entry: MessageInput,
    role: 'user' | 'assistant',
    agentId: string,
    materials: readonly LoadedMaterial[] = [],
  ) {
    return transaction(this.db, () => {
      identifier.parse(runId);
      const opening = role === 'assistant';
      if (opening && entry.parentId !== null) throw new AppError('INVALID_REQUEST');
      if (this.activeId(target)) throw new AppError('RUN_ALREADY_ACTIVE');
      if (this.tip(target) !== entry.parentId) throw new AppError('TIP_CONFLICT');
      this.db
        .prepare(
          'INSERT INTO runs(id,session_id,thread_id,status,created_at,finished_at,agent_id) VALUES(?,?,?,?,?,?,?)',
        )
        .run(
          runId,
          ...ids(target),
          opening ? 'completed' : 'running',
          entry.timestamp,
          opening ? entry.timestamp : null,
          agentId,
        );
      const materialIds = this.#appendMaterials(target, runId, materials);
      const message = this.#appendEntry(target, {
        ...entry,
        parentId: materialIds.at(-1) ?? entry.parentId,
        runId,
        type: 'message',
        role,
        status: 'complete',
      });
      return { message, materialIds };
    });
  }

  createPlayerRun(
    target: ThreadRef,
    runId: string,
    text: string,
    agentId: string,
    materials: readonly LoadedMaterial[],
    parentId: string | null,
  ) {
    return transaction(this.db, () => {
      const timestamp = Date.now(),
        id = randomUUID();
      return this.createRun(
        target,
        runId,
        {
          id,
          timestamp,
          parentId,
          payload: { message: { role: 'user', content: text, timestamp } },
        },
        'user',
        agentId,
        materials,
      );
    });
  }

  appendSummary(target: ThreadRef, input: CompactionInput, usage?: RunUsage) {
    return transaction(this.db, () => {
      const parent = this.#requireEntry(target, input.parentId);
      if (parent.runId !== input.runId) throw new AppError('TIP_CONFLICT');
      if (!input.text.trim()) throw new AppError('INVALID_REQUEST');
      // A previously retained user turn can outlive several of its tool batches.
      // Re-summarizing that turn must keep those batches covered.
      const previous = this.db
        .prepare(
          `SELECT ext_data FROM entries WHERE session_id=? AND thread_id=?
        AND type='compaction' ORDER BY seq DESC LIMIT 1`,
        )
        .get(...ids(target));
      const last = previous ? JSON.parse(String(previous.ext_data)) : null;
      const coveredThroughEntryId =
        last?.retainedInputEntryId === input.coveredThroughEntryId
          ? String(last.coveredThroughEntryId)
          : input.coveredThroughEntryId;
      const { covered } = this.#boundary(
        target,
        parent.seq,
        coveredThroughEntryId,
        input.firstKeptEntryId,
        input.retainedInputEntryId,
      );
      if (
        last &&
        last.retainedInputEntryId !== input.coveredThroughEntryId &&
        covered.seq <= this.#requireEntry(target, last.coveredThroughEntryId).seq
      )
        throw new AppError('INVALID_NARRATIVE_HISTORY');
      const extData: JsonObject = {
        coveredThroughEntryId,
        firstKeptEntryId: input.firstKeptEntryId,
        tokensBefore: input.tokensBefore,
      };
      if (input.retainedInputEntryId) extData.retainedInputEntryId = input.retainedInputEntryId;
      if (usage) this.progress(target, input.runId, usage);
      return this.#appendEntry(target, {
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
    });
  }

  #appendMaterials(target: ThreadRef, runId: string, materials: readonly LoadedMaterial[]) {
    return transaction(this.db, () => {
      let parentId = this.tip(target);
      return materials.map((material) => {
        parentId = this.#appendEntry(target, {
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
    target: ThreadRef,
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
      const tip = this.tip(target);
      if (this.activeId(target) !== runId) throw new AppError('MESSAGE_PERSIST_FAILED');
      if (id !== tip) {
        return this.#appendEntry(target, {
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
            "WHERE session_id=? AND thread_id=? AND run_id=? AND id=? AND type='message' AND role='assistant' AND status='streaming'",
        )
        .run(message.timestamp, payload, encodeJson(extData), status, Date.now(), ...ids(target), runId, id);
      if (!changed.changes) throw new AppError('MESSAGE_PERSIST_FAILED');
      return this.#requireEntry(target, id);
    });
  }

  appendToolResult(target: ThreadRef, runId: string, message: ToolResultMessage, meta: ToolMeta) {
    const payload = JSON.parse(encodeJson({ message }, 'object', { omitUndefinedProperties: true })) as JsonObject;
    return transaction(this.db, () => {
      const assistant = this.#requireEntry(target, meta.assistantEntryId);
      if (assistant.role !== 'assistant' || assistant.runId !== runId) throw new AppError('INVALID_NARRATIVE_HISTORY');
      const call = acceptedCalls(assistant)[meta.order];
      if (!call || call.id !== message.toolCallId || call.name !== message.toolName)
        throw new AppError('INVALID_NARRATIVE_HISTORY');
      const existing = this.db
        .prepare(
          "SELECT * FROM entries WHERE session_id=? AND thread_id=? AND run_id=? AND type='message' AND role='toolResult' " +
            "AND json_extract(ext_data,'$.tool.assistantEntryId')=? AND json_extract(payload,'$.message.toolCallId')=?",
        )
        .get(...ids(target), runId, assistant.id, call.id);
      if (existing) {
        const saved = decodeEntry(existing);
        if (!isDeepStrictEqual(saved.payload, payload) || !isDeepStrictEqual(saved.extData, { tool: meta }))
          throw new AppError('MESSAGE_PERSIST_FAILED');
        return { id: saved.id, inserted: false };
      }
      if (this.activeId(target) !== runId) throw new AppError('MESSAGE_PERSIST_FAILED');
      const tip = this.tip(target);
      const parent = tip && this.#requireEntry(target, tip);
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
      this.#appendEntry(target, {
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
  #closeTranscript(target: ThreadRef, runId: string) {
    this.db
      .prepare(
        "UPDATE entries SET status='partial',ext_data=?,updated_at=? " +
          "WHERE session_id=? AND thread_id=? AND run_id=? AND status='streaming'",
      )
      .run(encodeJson({ unfinalized: true }), Date.now(), ...ids(target), runId);
    const entries = this.#runMessages(target, [runId]);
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
        target,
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

  progress(target: ThreadRef, runId: string, usage: RunUsage, checkpoint?: Checkpoint) {
    if (checkpoint) {
      const { throughEntryId, compactionId } = checkpointSchema.parse(checkpoint);
      if (compactionId !== null && this.#requireEntry(target, compactionId).type !== 'compaction')
        throw new AppError('INVALID_NARRATIVE_HISTORY');
      if (throughEntryId !== null) {
        const end = this.#requireEntry(target, throughEntryId);
        if (end.runId !== runId || (end.role !== 'user' && end.role !== 'toolResult'))
          throw new AppError('INVALID_NARRATIVE_HISTORY');
        if (end.role === 'toolResult') this.#assertBatchClosed(target, end);
      }
    }
    const saved = this.db
      .prepare(
        `UPDATE runs SET usage=?,context_checkpoint_json=coalesce(?,context_checkpoint_json)
      WHERE session_id=? AND thread_id=? AND id=? AND status IN ('running','stopping')`,
      )
      .run(encodeUsage(usage), checkpoint ? JSON.stringify(checkpoint) : null, ...ids(target), runId);
    if (!saved.changes) throw new AppError('RUN_NOT_FOUND');
  }

  finishRun(
    target: ThreadRef,
    runId: string,
    reason: NarrativeStopReason | null,
    stats: UsageReport | null,
    onCommit?: () => void,
  ) {
    return transaction(this.db, () => {
      const run = this.requireRun(target, runId);
      if (run.finishedAt !== null) throw new AppError('RUN_NOT_FOUND');
      const transcript = this.#closeTranscript(target, runId);
      if (transcript.interrupted.length) reason ??= 'model_output_invalid';
      const usage = stats?.usage ?? { ...run.usage, complete: false };
      const failure = stats?.budgetFailure;
      const diagnostics = failure
        ? JSON.stringify(checkpointSchema.shape.diagnostics.shape.budgetFailure.parse(failure))
        : null;
      const initial = failure
        ? JSON.stringify(
            checkpointSchema.parse({
              compactionId: null,
              throughEntryId: null,
              diagnostics: {
                inputTokens: null,
                maxContextTokens: failure.inputLimit,
                maxOutputTokens: stats.maxOutputTokens,
                budgetFailure: failure,
              },
            }),
          )
        : null;
      const result = this.db
        .prepare(
          `UPDATE runs SET status=?, stop_reason=?, usage=?, finished_at=?,
        context_checkpoint_json=CASE WHEN ? IS NULL THEN context_checkpoint_json
          ELSE json_set(coalesce(context_checkpoint_json,?),'$.diagnostics.budgetFailure',json(?)) END
        WHERE session_id=? AND thread_id=? AND id=? AND status IN ('running','stopping')`,
        )
        .run(
          reason ? 'stopped' : 'completed',
          reason,
          encodeUsage(usage),
          Date.now(),
          diagnostics,
          initial,
          diagnostics,
          ...ids(target),
          runId,
        );
      if (result.changes !== 1) throw new AppError('RUN_NOT_FOUND');
      {
        const sum = addUsage(this.usage(target), usage);
        this.db
          .prepare('UPDATE threads SET usage=?,updated_at=? WHERE session_id=? AND id=?')
          .run(encodeUsage(sum), Date.now(), ...ids(target));
      }
      onCommit?.();
      return { stopReason: reason, usage, tipEntryId: this.tip(target), ...transcript };
    });
  }
  markStopping(target: ThreadRef, runId: string) {
    if (
      !this.db
        .prepare(
          "UPDATE runs SET status='stopping' WHERE session_id=? AND thread_id=? AND id=? AND status IN ('running','stopping')",
        )
        .run(...ids(target), runId).changes
    )
      throw new AppError('RUN_NOT_FOUND');
  }

  recoverInterruptedRuns() {
    // Each owner settles independently. A later failure must not undo a committed recovery.
    const runs = this.db
      .prepare("SELECT session_id,thread_id,id,status FROM runs WHERE status IN ('running','stopping') ORDER BY seq")
      .all();
    for (const run of runs)
      this.finishRun(
        { sessionId: String(run.session_id), threadId: String(run.thread_id) },
        String(run.id),
        run.status === 'stopping' ? 'cancelled' : 'server_shutdown',
        null,
      );
  }

  requireRun(target: ThreadRef, runId: string) {
    const row = this.db
      .prepare(`SELECT ${runColumns} FROM runs WHERE session_id=? AND thread_id=? AND id=?`)
      .get(...ids(target), runId);
    if (!row) throw new AppError('RUN_NOT_FOUND');
    return decodeRun(row);
  }

  hasUnsettledRun(sessionId: string) {
    return !!this.db
      .prepare("SELECT 1 FROM runs WHERE session_id=? AND status IN ('running','stopping') LIMIT 1")
      .get(sessionId);
  }

  activeId(target: ThreadRef) {
    const row = this.db
      .prepare("SELECT id FROM runs WHERE session_id=? AND thread_id=? AND status IN ('running','stopping')")
      .get(...ids(target));
    return row ? String(row.id) : null;
  }

  #runMessages(target: ThreadRef, runIds: string[]) {
    if (!runIds.length) return [];
    const placeholders = runIds.map(() => '?').join(',');
    return this.db
      .prepare(
        "SELECT * FROM entries WHERE session_id=? AND thread_id=? AND type='message' AND run_id IN (" +
          placeholders +
          ') ORDER BY run_id,seq',
      )
      .all(...ids(target), ...runIds)
      .map(decodeEntry);
  }

  readRun(target: ThreadRef, runId: string) {
    return transaction(this.db, () => {
      const run = this.requireRun(target, runId);
      return { run, entries: this.#runMessages(target, [runId]) };
    });
  }

  readRuns(target: ThreadRef, options: RunOptions) {
    return transaction(this.db, () => {
      const session = this.db
        .prepare('SELECT tip_entry_id FROM threads WHERE session_id=? AND id=?')
        .get(...ids(target));
      if (!session) throw new AppError('THREAD_NOT_FOUND');
      const limit = options.limit ?? 5;
      const rows = this.db
        .prepare(
          `SELECT ${runColumns} FROM runs WHERE session_id=? AND thread_id=? AND seq<? ORDER BY seq DESC LIMIT ?`,
        )
        .all(...ids(target), options.beforeSeq ?? Number.MAX_SAFE_INTEGER, limit + 1);
      const selected = rows.slice(0, limit).map(decodeRun);
      const hasMore = rows.length > limit;
      return {
        selected,
        entries: this.#runMessages(
          target,
          selected.map((run) => run.id),
        ),
        tipEntryId: session.tip_entry_id === null ? null : String(session.tip_entry_id),
        activeRunId: this.activeId(target),
        hasMore,
        nextSeq: hasMore ? selected.at(-1)!.seq : null,
      };
    });
  }

  usage(target: ThreadRef) {
    const row = this.db.prepare('SELECT usage FROM threads WHERE session_id=? AND id=?').get(...ids(target));
    if (!row) throw new AppError('THREAD_NOT_FOUND');
    return decodeUsage(row.usage);
  }

  diagnostics(target: ThreadRef) {
    const row = this.db
      .prepare(
        `SELECT json_extract(context_checkpoint_json,'$.diagnostics') AS diagnostics
      FROM runs WHERE session_id=? AND thread_id=? AND context_checkpoint_json IS NOT NULL ORDER BY seq DESC LIMIT 1`,
      )
      .get(...ids(target));
    return row?.diagnostics ? checkpointSchema.shape.diagnostics.parse(JSON.parse(String(row.diagnostics))) : null;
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

  #requireEntry(target: ThreadRef, entryId: string): SessionEntry {
    const row = this.getEntry(target, entryId);
    if (!row) throw new AppError('ENTRY_NOT_FOUND');
    return row;
  }
}
