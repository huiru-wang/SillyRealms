import { isDeepStrictEqual } from 'node:util';
import type { AssistantMessage, ToolResultMessage } from '@earendil-works/pi-ai';
import type { ToolView } from '@sillyrealms/sdk/tool-contract';
import { acceptedCalls, decodeKind, type PartialDisplay, type ToolMeta } from './entry.js';
import { projectTranscript, publicMessage, finishedTool } from './transcript.js';
import { randomUUID } from 'node:crypto';
import { validateStateItems } from '@sillyrealms/sdk/state-validation';
import { transaction } from '../../infrastructure/database/transaction.js';
import { contextActivationSchema, type ContextActivation } from './context-activation.js';
import type { DatabaseSync } from 'node:sqlite';
import { identifier, metricsSchema, runtimeConfigSchema } from './schema.js';
import { AppError } from '../../platform/errors.js';
import { encodeJson, type JsonObject, type JsonValue } from '../../infrastructure/database/connection.js';
import type { SessionEntry, LoadedMaterial, CreateSessionInput, SessionRuntimeConfig, RequestMetrics, SessionGroupOptions, SessionListOptions, UpdateSessionInput, NarrativeStopReason } from './types.js';
import { aggregateUsage, decodeMetrics, decodeRun, type MessageInput, type RunOptions, type SummaryInput, type CompactionInput } from './run.js';

const runColumns = `id, seq, status, stop_reason, created_at, finished_at, metrics_json,
  json_array_length(state) > 0 AS has_run_state`;

function encodeRunState(value: JsonValue[] | null) {
  const json = encodeJson(value ?? [], 'array');
  validateStateItems(JSON.parse(json));
  return json;
}

export type SessionRow = {
  id: string; world_id: string; runtime_config: SessionRuntimeConfig;
  user_character_id: string; tip_entry_id: string | null; title: string | null;
  state: JsonObject; created_at: number; updated_at: number;
};
function encodeConfig(config: SessionRuntimeConfig) {
  return encodeJson({
    narrative_preset_id: config.narrativePresetId, api_model_config_id: config.apiModelConfigId,
    thinking_level: config.thinkingLevel,
    font_size: config.fontSize,
  }, 'object');
}

function decodeSession(row: Record<string, unknown>): SessionRow {
  const config = JSON.parse(String(row.runtime_config));
  return {
    id: String(row.id), world_id: String(row.world_id), user_character_id: String(row.user_character_id),
    runtime_config: runtimeConfigSchema.parse({
      narrativePresetId: config.narrative_preset_id, apiModelConfigId: config.api_model_config_id,
      thinkingLevel: config.thinking_level ?? null,
      fontSize: config.font_size,
    }),
    tip_entry_id: row.tip_entry_id === null ? null : String(row.tip_entry_id),
    title: row.title === null ? null : String(row.title),
    state: JSON.parse(String(row.state)) as JsonObject,
    created_at: Number(row.created_at), updated_at: Number(row.updated_at),
  };
}

function decodeEntry(row: Record<string, unknown>): SessionEntry {
  const timestamp = Number(row.timestamp);
  const kind = decodeKind({ type: row.type, role: row.role, status: row.status,
    payload: JSON.parse(String(row.payload)), extData: JSON.parse(String(row.ext_data)) }, timestamp);
  return {
    ...kind, timestamp, id: String(row.id), sessionId: String(row.session_id),
    parentId: row.parent_id === null ? null : String(row.parent_id), runId: String(row.run_id),
    seq: Number(row.seq), createdAt: Number(row.created_at), updatedAt: Number(row.updated_at),
  };
}

const sessionColumns = 'id,world_id,runtime_config,user_character_id,tip_entry_id,title,state,created_at,updated_at';

/** Module-private persistence for sessions, runs and entries. */
export class SessionRepository {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) { this.#db = db; }

  usesModel(id: string): boolean {
    return !!this.#db.prepare('SELECT 1 FROM sessions WHERE model_ref=? LIMIT 1').get(id);
  }

  exists(id: string): boolean {
    return this.#db.prepare('SELECT 1 FROM sessions WHERE id=?').get(id) !== undefined;
  }

  get(id: string): SessionRow | null {
    const row = this.#db.prepare('SELECT ' + sessionColumns + ' FROM sessions WHERE id=?').get(id);
    return row ? decodeSession(row) : null;
  }

  getContextActivation(id: string) {
    const row = this.#db.prepare('SELECT world_id,context_activation_json FROM sessions WHERE id=?').get(id);
    if (!row) throw new AppError('SESSION_NOT_FOUND');
    const ids = row.context_activation_json === null ? null
      : contextActivationSchema.parse(JSON.parse(String(row.context_activation_json)));
    return { worldId: String(row.world_id), ids };
  }

  create(value: CreateSessionInput & { id: string; runtimeConfig: SessionRuntimeConfig }): SessionRow {
    const state = encodeJson(value.state ?? {}, 'object');
    const now = Date.now();
    this.#db.prepare(
      'INSERT INTO sessions(id,world_id,runtime_config,user_character_id,tip_entry_id,title,state,created_at,updated_at) ' +
      'VALUES(?,?,?,?,NULL,?,?,?,?)',
    ).run(value.id, value.worldId, encodeConfig(value.runtimeConfig), value.userCharacterId, value.title ?? null, state, now, now);
    return this.#requireSession(value.id);
  }

  list(options: SessionListOptions & { limit: number }): SessionRow[] {
    const clauses: string[] = [], values: (string | number)[] = [];
    if (options.worldId !== undefined) {
      clauses.push('world_id=?'); values.push(options.worldId);
    }
    if (options.before !== undefined) {
      clauses.push('(updated_at<? OR (updated_at=? AND id<?))');
      values.push(options.before.updatedAt, options.before.updatedAt, options.before.id);
    }
    const where = clauses.length ? ' WHERE ' + clauses.join(' AND ') : '';
    return this.#db.prepare('SELECT ' + sessionColumns + ' FROM sessions' + where + ' ORDER BY updated_at DESC,id DESC LIMIT ?')
      .all(...values, options.limit).map(decodeSession);
  }

  listPage(options: SessionListOptions & { limit: number }): { items: SessionRow[]; hasMore: boolean } {
    const rows = this.list({ ...options, limit: options.limit + 1 });
    return { items: rows.slice(0, options.limit), hasMore: rows.length > options.limit };
  }

  listIds(): string[] {
    return this.#db.prepare('SELECT id FROM sessions').all().map(row => String(row.id));
  }

  listWorldGroups({ limit, before }: SessionGroupOptions, visibleIds?: readonly string[]) {
    const access = visibleIds === undefined ? '' : 'id IN (SELECT value FROM json_each(?))';
    const ids = visibleIds === undefined ? [] : [JSON.stringify(visibleIds)];
    return transaction(this.#db, () => {
      const groups = this.#db.prepare(
        'SELECT world_id, MAX(updated_at) AS latest FROM sessions ' +
        (access ? 'WHERE ' + access + ' ' : '') + 'GROUP BY world_id ' +
        (before ? 'HAVING (MAX(updated_at), world_id) < (?, ?) ' : '') +
        'ORDER BY latest DESC, world_id DESC LIMIT ?'
      ).all(...ids, ...(before ? [before.lastSessionUpdatedAt, before.worldId] : []), limit + 1);
      const worldIds = groups.slice(0, limit).map(row => String(row.world_id));
      const rows = worldIds.length ? this.#db.prepare(
        'SELECT world_id, id, title, updated_at FROM sessions WHERE world_id IN (SELECT value FROM json_each(?)) ' +
        (access ? 'AND ' + access + ' ' : '') + 'ORDER BY world_id DESC, updated_at DESC, id DESC'
      ).all(JSON.stringify(worldIds), ...ids) : [];
      return { worldIds, rows, hasMore: groups.length > limit };
    });
  }

  listUsingPreset(presetId: string) {
    return this.#db.prepare('SELECT id, title FROM sessions WHERE narrative_preset_ref = ? ORDER BY title, id')
      .all(presetId).map(row => ({ id: String(row.id), name: row.title === null ? null : String(row.title) }));
  }

  listIdsByWorld(worldId: string): string[] {
    return this.#db.prepare('SELECT id FROM sessions WHERE world_id=? ORDER BY id').all(worldId).map(row => String(row.id));
  }

  countByWorldIds(worldIds: readonly string[]): Record<string, number> {
    const result = Object.fromEntries(worldIds.map(id => [id, 0]));
    for (let offset = 0; offset < worldIds.length; offset += 500) {
      const batch = worldIds.slice(offset, offset + 500);
      const placeholders = batch.map(() => '?').join(',');
      const rows = this.#db.prepare(
        'SELECT world_id,count(*) AS count FROM sessions WHERE world_id IN (' + placeholders + ') GROUP BY world_id',
      ).all(...batch);
      for (const row of rows) result[String(row.world_id)] = Number(row.count);
    }
    return result;
  }

  update(id: string, patch: UpdateSessionInput): SessionRow {
    return transaction(this.#db, () => {
      const current = this.#requireSession(id);
      if (patch.expectedModelConfigId !== undefined && current.runtime_config.apiModelConfigId !== patch.expectedModelConfigId)
        throw new AppError('REFERENCE_CONFLICT');
      if (patch.onlyIfModelUnset && current.runtime_config.apiModelConfigId !== null) return current;
      if (!Object.values(patch).some(value => value !== undefined)) return current;
      const config = runtimeConfigSchema.parse({ ...current.runtime_config, ...patch.runtimeConfig });
      if (config.apiModelConfigId !== current.runtime_config.apiModelConfigId) config.thinkingLevel = null;
      this.#db.prepare('UPDATE sessions SET runtime_config=?,title=?,updated_at=? WHERE id=?')
        .run(encodeConfig(config), patch.title === undefined ? current.title : patch.title, Date.now(), id);
      return this.#requireSession(id);
    });
  }

  delete(id: string): boolean {
    return transaction(this.#db, () => {
      this.#db.prepare('DELETE FROM runs WHERE session_id=?').run(id);
      return this.#db.prepare('DELETE FROM sessions WHERE id=?').run(id).changes > 0;
    });
  }

  getEntry(sessionId: string, entryId: string): SessionEntry | null {
    const row = this.#db.prepare('SELECT * FROM entries WHERE session_id=? AND id=?').get(sessionId, entryId);
    return row ? decodeEntry(row) : null;
  }

  /** Check the expected predecessor and advance the tip with the insertion in one transaction. */
  #appendEntry(sessionId: string, value: MessageInput & {
    runId: string; extData?: JsonObject; status: SessionEntry['status']; type: SessionEntry['type']; role: SessionEntry['role'];
  }): SessionEntry {
    identifier.parse(value.id);
    const payload = encodeJson(value.payload, 'object'), ext = encodeJson(value.extData ?? {}, 'object');
    return transaction(this.#db, () => {
      const session = this.#requireSession(sessionId);
      const parent = value.parentId;
      if (parent !== session.tip_entry_id) throw new AppError('TIP_CONFLICT');
      const latest = this.#db.prepare('SELECT id,seq FROM entries WHERE session_id=? ORDER BY seq DESC LIMIT 1').get(sessionId);
      if (parent !== (latest?.id ?? null)) throw new AppError('INVALID_PARENT_CHAIN');
      const seq = Number(latest?.seq ?? 0) + 1;
      const now = Date.now();
      this.#db.prepare(
        'INSERT INTO entries(id,session_id,parent_id,run_id,seq,type,role,timestamp,payload,ext_data,status,created_at,updated_at) ' +
        'VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
      ).run(value.id, sessionId, parent, value.runId, seq, value.type, value.role, value.timestamp,
        payload, ext, value.status, now, now);
      this.#db.prepare('UPDATE sessions SET tip_entry_id=?,updated_at=? WHERE id=?').run(value.id, now, sessionId);
      return this.#requireEntry(sessionId, value.id);
    });
  }

  contextEntries(sessionId: string, tipId: string): SessionEntry[] {
    return this.#db.prepare('SELECT * FROM entries WHERE session_id=? AND seq <= ' +
      '(SELECT seq FROM entries WHERE session_id=? AND id=?) ORDER BY seq')
      .all(sessionId, sessionId, tipId).map(decodeEntry);
  }

  contextHistory(sessionId: string, tipId: string, includeCurrentTurn = false) {
    const tip = this.#requireEntry(sessionId, tipId);
    const compacted = this.#db.prepare("SELECT * FROM entries WHERE session_id=? AND seq<=? AND type='compaction' " +
      "AND json_type(ext_data,'$.firstKeptEntryId')='text' ORDER BY seq DESC LIMIT 1").get(sessionId, tip.seq);
    const summary = compacted ? decodeEntry(compacted) : null;
    if (summary && summary.type !== 'compaction') throw new AppError('INVALID_NARRATIVE_HISTORY');
    let floor = summary ? this.#requireEntry(sessionId, String(summary.extData.firstKeptEntryId)).seq : 0;
    const retainedFloor = floor;
    // The follow-up agent needs this turn's input, tool results and final reply even after compaction.
    if (includeCurrentTurn && floor > 0) {
      const first = this.#db.prepare('SELECT MIN(seq) AS seq FROM entries WHERE session_id=? AND run_id=?').get(sessionId, tip.runId);
      floor = Math.min(floor, Number(first!.seq));
    }
    const entries = this.#db.prepare("SELECT * FROM entries WHERE session_id=? AND seq BETWEEN ? AND ? AND type IN ('message','material') ORDER BY seq")
      .all(sessionId, floor, tip.seq).map(decodeEntry);
    if (typeof summary?.extData.retainedInputEntryId === 'string') {
      const input = this.#requireEntry(sessionId, summary.extData.retainedInputEntryId);
      if (input.type !== 'message' || input.role !== 'user' || input.runId !== summary.runId || input.seq >= retainedFloor)
        throw new AppError('INVALID_NARRATIVE_HISTORY');
      if (input.seq < floor) entries.unshift(input);
    }
    // Activation has a fixed Run window independent of the adopted prompt checkpoint.
    const scanMessages = this.#db.prepare(`
      SELECT * FROM entries INDEXED BY idx_entries_run
      WHERE session_id=? AND seq<=? AND type='message' AND role IN ('user','assistant')
        AND run_id IN (SELECT id FROM runs WHERE session_id=? AND seq<=
          (SELECT seq FROM runs WHERE session_id=? AND id=?) ORDER BY seq DESC LIMIT 2)
      ORDER BY seq
    `).all(sessionId, tip.seq, sessionId, sessionId, tip.runId).map(row => publicMessage(decodeEntry(row)).content);
    return { entries, summary, scanMessages, runId: tip.runId };
  }

  createRun(sessionId: string, runId: string, entry: MessageInput,
    role: 'user' | 'assistant', openingState: JsonValue[] = []) {
    return transaction(this.#db, () => {
      identifier.parse(runId);
      const opening = role === 'assistant';
      if (opening && entry.parentId !== null) throw new AppError('INVALID_REQUEST');
      if (this.#activeId(sessionId)) throw new AppError('RUN_ALREADY_ACTIVE');
      const state = opening ? encodeRunState(openingState) : this.#previousState(sessionId);
      this.#db.prepare('INSERT INTO runs(id,session_id,status,created_at,finished_at,state) VALUES(?,?,?,?,?,?)')
        .run(runId, sessionId, opening ? 'completed' : 'running', entry.timestamp,
          opening ? entry.timestamp : null, state);
      return this.#appendEntry(sessionId, { ...entry, runId, type: 'message', role, status: 'complete' });
    });
  }

  createPlayerRun(sessionId: string, runId: string, text: string) {
    return transaction(this.#db, () => {
      const parentId = this.#requireSession(sessionId).tip_entry_id;
      const timestamp = Date.now(), id = randomUUID();
      return this.createRun(sessionId, runId, {
        id, timestamp, parentId, payload: { message: { role: 'user', content: text, timestamp } },
      }, 'user');
    });
  }

  #validateMetrics(sessionId: string, runId: string, incoming: RequestMetrics) {
    const result = metricsSchema.safeParse(incoming);
    if (!result.success) throw new AppError('INVALID_REQUEST_METRICS');
    const ids = result.data.requests.map(request => request.requestId);
    if (ids.length && this.#db.prepare(
      "SELECT 1 FROM runs r, json_tree(r.metrics_json) fact WHERE r.session_id=? AND r.id<>? " +
      "AND fact.key='requestId' AND fact.value IN (SELECT value FROM json_each(?)) LIMIT 1",
    ).get(sessionId, runId, JSON.stringify(ids))) throw new AppError('DUPLICATE_REQUEST_METRICS');
    return result.data;
  }

  recordSummaryAttempt(sessionId: string, runId: string, id: string, metrics: RequestMetrics) {
    transaction(this.#db, () => {
      const run = this.requireRun(sessionId, runId);
      run.metrics.summaries[id] = this.#validateMetrics(sessionId, runId, metrics);
      aggregateUsage([run.metrics]);
      this.#db.prepare('UPDATE runs SET metrics_json=? WHERE session_id=? AND id=?')
        .run(encodeJson(run.metrics), sessionId, runId);
    });
  }

  appendSummary(sessionId: string, input: SummaryInput | CompactionInput) {
    return transaction(this.#db, () => {
      const parent = this.#requireEntry(sessionId, input.parentId);
      if (parent.runId !== input.runId) throw new AppError('TIP_CONFLICT');
      const run = this.requireRun(sessionId, input.runId);
      if (!input.text.trim()) throw new AppError('INVALID_REQUEST');
      let extData: JsonObject;
      if ('firstKeptEntryId' in input) {
        const kept = this.#requireEntry(sessionId, input.firstKeptEntryId);
        if (kept.seq > parent.seq || kept.type === 'compaction' || kept.role === 'toolResult') throw new AppError('INVALID_NARRATIVE_HISTORY');
        extData = { firstKeptEntryId: kept.id, tokensBefore: input.tokensBefore };
        if (input.retainedInputEntryId) {
          const user = this.#requireEntry(sessionId, input.retainedInputEntryId);
          if (user.type !== 'message' || user.role !== 'user' || user.seq >= kept.seq || user.runId !== input.runId)
            throw new AppError('INVALID_NARRATIVE_HISTORY');
          extData.retainedInputEntryId = user.id;
        }
      } else {
        const covered = this.getEntry(sessionId, input.coveredThroughEntryId);
        if (!/^[a-f0-9]{64}$/.test(input.sourceHash) || covered?.type !== 'message') throw new AppError('INVALID_REQUEST');
        extData = { summary: { coveredThroughEntryId: input.coveredThroughEntryId, sourceHash: input.sourceHash,
          ...(input.previousSummaryEntryId ? { previousSummaryEntryId: input.previousSummaryEntryId } : {}) } };
      }
      const entry = this.#appendEntry(sessionId, {
        id: input.id, runId: input.runId, parentId: input.parentId, timestamp: Date.now(), type: 'compaction', role: null,
        status: null, payload: { summary: input.text },
        extData,
      });
      if (input.metrics) {
        run.metrics.summaries[input.id] = this.#validateMetrics(sessionId, input.runId, input.metrics);
        aggregateUsage([run.metrics]);
        this.#db.prepare('UPDATE runs SET metrics_json=? WHERE session_id=? AND id=?').run(encodeJson(run.metrics), sessionId, input.runId);
      }
      return entry;
    });
  }

  appendMaterials(sessionId: string, runId: string, materials: readonly LoadedMaterial[]) {
    return transaction(this.#db, () => {
      let parentId = this.#requireSession(sessionId).tip_entry_id;
      return materials.map(material => {
        parentId = this.#appendEntry(sessionId, { id: randomUUID(), parentId, runId, timestamp: Date.now(),
          type: 'material', role: null, status: null,
          payload: { text: material.text, details: [{ kind: material.kind, id: material.id }] } }).id;
        return parentId;
      });
    });
  }

  saveAssistant(sessionId: string, runId: string, value: {
    id: string; parentId?: string | null; message: AssistantMessage; status: 'streaming' | 'complete' | 'partial';
    partialDisplay?: PartialDisplay; invalidCalls?: true;
  }) {
    const { id, message, status, partialDisplay, invalidCalls } = value;
    const payload = encodeJson({ message }, 'object', { omitUndefinedProperties: true });
    const extData = { ...(partialDisplay && { partialDisplay }), ...(invalidCalls && { invalidCalls }) };
    return transaction(this.#db, () => {
      const tip = this.#requireSession(sessionId).tip_entry_id;
      if (this.#activeId(sessionId) !== runId) throw new AppError('MESSAGE_PERSIST_FAILED');
      if (id !== tip) {
        return this.#appendEntry(sessionId, { id, runId, type: 'message', role: 'assistant', status,
          parentId: value.parentId === undefined ? tip : value.parentId, timestamp: message.timestamp,
          payload: JSON.parse(payload), extData });
      }
      const changed = this.#db.prepare("UPDATE entries SET timestamp=?,payload=?,ext_data=?,status=?,updated_at=? " +
        "WHERE session_id=? AND run_id=? AND id=? AND type='message' AND role='assistant' AND status='streaming'")
        .run(message.timestamp, payload, encodeJson(extData), status, Date.now(), sessionId, runId, id);
      if (!changed.changes) throw new AppError('MESSAGE_PERSIST_FAILED');
      return this.#requireEntry(sessionId, id);
    });
  }

  appendToolResult(sessionId: string, runId: string, message: ToolResultMessage, meta: ToolMeta) {
    const payload = JSON.parse(encodeJson({ message }, 'object', { omitUndefinedProperties: true })) as JsonObject;
    return transaction(this.#db, () => {
      const assistant = this.#requireEntry(sessionId, meta.assistantEntryId);
      if (assistant.role !== 'assistant' || assistant.runId !== runId) throw new AppError('INVALID_NARRATIVE_HISTORY');
      const call = acceptedCalls(assistant)[meta.order];
      if (!call || call.id !== message.toolCallId || call.name !== message.toolName)
        throw new AppError('INVALID_NARRATIVE_HISTORY');
      const existing = this.#db.prepare("SELECT * FROM entries WHERE session_id=? AND run_id=? AND type='message' AND role='toolResult' " +
        "AND json_extract(ext_data,'$.tool.assistantEntryId')=? AND json_extract(payload,'$.message.toolCallId')=?")
        .get(sessionId, runId, assistant.id, call.id);
      if (existing) {
        const saved = decodeEntry(existing);
        if (!isDeepStrictEqual(saved.payload, payload) || !isDeepStrictEqual(saved.extData, { tool: meta }))
          throw new AppError('MESSAGE_PERSIST_FAILED');
        return { id: saved.id, inserted: false };
      }
      if (this.#activeId(sessionId) !== runId) throw new AppError('MESSAGE_PERSIST_FAILED');
      const tip = this.#requireSession(sessionId).tip_entry_id;
      const parent = tip && this.#requireEntry(sessionId, tip);
      if (!parent || (meta.order === 0 ? parent.id !== assistant.id :
          parent.role !== 'toolResult' || parent.extData.tool.assistantEntryId !== assistant.id ||
          parent.extData.tool.order !== meta.order - 1)) throw new AppError('TIP_CONFLICT');
      const id = randomUUID();
      this.#appendEntry(sessionId, { id, runId, parentId: tip, timestamp: message.timestamp,
        type: 'message', role: 'toolResult', status: null, payload, extData: { tool: meta } });
      return { id, inserted: true };
    });
  }

  /** Only close missing results after Pi has stopped, or during exclusive startup recovery. */
  #closeTranscript(sessionId: string, runId: string) {
    this.#db.prepare("UPDATE entries SET status='partial',ext_data=?,updated_at=? " +
      "WHERE session_id=? AND run_id=? AND status='streaming'")
      .run(encodeJson({ unfinalized: true }), Date.now(), sessionId, runId);
    const entries = this.#runMessages(sessionId, [runId]);
    const { messages, tools } = projectTranscript(entries);
    const interrupted: ToolView[] = [];
    for (const view of tools) {
      if (view.status !== 'running') continue;
      const assistant = entries.find(row => row.id === view.assistantEntryId);
      if (assistant?.role !== 'assistant') throw new AppError('INVALID_NARRATIVE_HISTORY');
      const call = acceptedCalls(assistant)[view.order]!;
      const meta: ToolMeta = { assistantEntryId: assistant.id, order: view.order, source: 'interruption',
        status: 'interrupted', display: { label: view.label, summary: '已中断' } };
      const saved = this.appendToolResult(sessionId, runId, {
        role: 'toolResult', toolCallId: call.id, toolName: call.name, timestamp: Date.now(),
        isError: true, details: [], content: [{type:'text', text:'Tool execution interrupted; no committed result.'}],
      }, meta);
      interrupted.push(finishedTool(view, saved.id, meta));
    }
    return { savedMessageIds: messages.map(m => m.id), interrupted };
  }

  finishRun(sessionId: string, runId: string, reason: NarrativeStopReason | null, main: RequestMetrics | null, activation?: ContextActivation) {
    return transaction(this.#db, () => {
      const run = this.requireRun(sessionId, runId);
      const transcript = this.#closeTranscript(sessionId, runId);
      if (transcript.interrupted.length) reason ??= 'model_output_invalid';
      run.metrics.main = main === null ? null : this.#validateMetrics(sessionId, runId, main);
      const usage = aggregateUsage([run.metrics]);
      const result = this.#db.prepare("UPDATE runs SET status=?, stop_reason=?, metrics_json=?, finished_at=? " +
        "WHERE session_id=? AND id=? AND status IN ('running','stopping')")
        .run(reason ? 'stopped' : 'completed', reason, encodeJson(run.metrics), Date.now(), sessionId, runId);
      if (result.changes !== 1) throw new AppError('RUN_NOT_FOUND');
      if (activation) {
        const json = encodeJson(contextActivationSchema.parse(activation), 'object');
        this.#db.prepare('UPDATE sessions SET context_activation_json=? WHERE id=?').run(json, sessionId);
      }
      return { activationSaved: activation !== undefined, stopReason: reason, usage, tipEntryId: this.#requireSession(sessionId).tip_entry_id,
        ...transcript };
    });
  }

  markStopping(sessionId: string, runId: string) {
    if (!this.#db.prepare("UPDATE runs SET status='stopping' WHERE session_id=? AND id=? AND status IN ('running','stopping')")
      .run(sessionId, runId).changes) throw new AppError('RUN_NOT_FOUND');
  }

  recoverInterruptedRuns() {
    transaction(this.#db, () => {
      for (const run of this.#db.prepare("SELECT session_id,id FROM runs WHERE status IN ('running','stopping')").all())
        this.#closeTranscript(String(run.session_id), String(run.id));
      this.#db.prepare("UPDATE runs SET stop_reason=CASE status WHEN 'stopping' THEN 'cancelled' ELSE 'server_shutdown' END, " +
      "status='stopped',finished_at=? WHERE status IN ('running','stopping')").run(Date.now());
    });
  }

  requireRun(sessionId: string, runId: string) {
    const row = this.#db.prepare(`SELECT ${runColumns} FROM runs WHERE session_id=? AND id=?`).get(sessionId, runId);
    if (!row) throw new AppError('RUN_NOT_FOUND');
    return decodeRun(row);
  }

  #activeId(sessionId: string) {
    const row = this.#db.prepare("SELECT id FROM runs WHERE session_id=? AND status IN ('running','stopping')").get(sessionId);
    return row ? String(row.id) : null;
  }

  #runMessages(sessionId: string, runIds: string[]) {
    if (!runIds.length) return [];
    const placeholders = runIds.map(() => '?').join(',');
    return this.#db.prepare(
      "SELECT * FROM entries WHERE session_id=? AND type='message' AND run_id IN (" + placeholders + ") ORDER BY run_id,seq",
    ).all(sessionId, ...runIds).map(decodeEntry);
  }

  readRun(sessionId: string, runId: string) {
    return transaction(this.#db, () => {
      if (!this.exists(sessionId)) throw new AppError('SESSION_NOT_FOUND');
      const run = this.requireRun(sessionId, runId);
      return { run, entries: this.#runMessages(sessionId, [runId]) };
    });
  }

  readRuns(sessionId: string, options: RunOptions) {
    return transaction(this.#db, () => {
      const session = this.#db.prepare('SELECT tip_entry_id FROM sessions WHERE id=?').get(sessionId);
      if (!session) throw new AppError('SESSION_NOT_FOUND');
      const limit = options.limit ?? 5;
      const rows = this.#db.prepare(`SELECT ${runColumns} FROM runs WHERE session_id=? AND seq<? ORDER BY seq DESC LIMIT ?`)
        .all(sessionId, options.beforeSeq ?? Number.MAX_SAFE_INTEGER, limit + 1);
      const selected = rows.slice(0, limit).map(decodeRun);
      const hasMore = rows.length > limit;
      return {
        selected, entries: this.#runMessages(sessionId, selected.map(run => run.id)),
        tipEntryId: session.tip_entry_id === null ? null : String(session.tip_entry_id),
        activeRunId: this.#activeId(sessionId), hasMore, nextSeq: hasMore ? selected.at(-1)!.seq : null,
      };
    });
  }

  sessionMetrics(sessionId: string) {
    return this.#db.prepare('SELECT metrics_json FROM runs WHERE session_id=? ORDER BY seq').all(sessionId)
      .map(row => decodeMetrics(row.metrics_json));
  }

  latestMain(sessionId: string) {
    const row = this.#db.prepare(`SELECT metrics_json FROM runs WHERE session_id=? AND json_array_length(metrics_json,'$.main.requests')>0
      ORDER BY seq DESC LIMIT 1`).get(sessionId);
    if (!row) return null;
    return decodeMetrics(row.metrics_json).main;
  }

  getState(sessionId: string): JsonObject | null {
    const row = this.#db.prepare('SELECT state FROM sessions WHERE id=?').get(sessionId);
    return row ? JSON.parse(String(row.state)) as JsonObject : null;
  }

  setState(sessionId: string, value: JsonObject): JsonObject {
    const state = encodeJson(value, 'object');
    const result = this.#db.prepare('UPDATE sessions SET state=?,updated_at=? WHERE id=?')
      .run(state, Date.now(), sessionId);
    if (!result.changes) throw new AppError('SESSION_NOT_FOUND');
    return JSON.parse(state) as JsonObject;
  }

  #previousState(sessionId: string): string {
    const row = this.#db.prepare('SELECT state FROM runs WHERE session_id=? ' +
      'ORDER BY seq DESC LIMIT 1').get(sessionId);
    return String(row?.state ?? '[]');
  }

  previousRunState(sessionId: string, runId: string): JsonValue[] | undefined {
    const row = this.#db.prepare('SELECT state FROM runs WHERE session_id=? AND seq < ' +
      '(SELECT seq FROM runs WHERE session_id=? AND id=?) ORDER BY seq DESC LIMIT 1').get(sessionId, sessionId, runId);
    return row ? JSON.parse(String(row.state ?? '[]')) as JsonValue[] : undefined;
  }

  latestRunId(sessionId: string): string | undefined {
    const row = this.#db.prepare('SELECT id FROM runs WHERE session_id=? ORDER BY seq DESC LIMIT 1').get(sessionId);
    return row ? String(row.id) : undefined;
  }

  getRunState(sessionId: string, runId: string): JsonValue[] | undefined {
    const row = this.#db.prepare('SELECT state FROM runs WHERE session_id=? AND id=?').get(sessionId, runId);
    return row ? JSON.parse(String(row.state ?? '[]')) as JsonValue[] : undefined;
  }

  setRunState(sessionId: string, runId: string, value: JsonValue[] | null) {
    const result = this.#db.prepare('UPDATE runs SET state=? WHERE session_id=? AND id=?')
      .run(encodeRunState(value), sessionId, runId);
    if (!result.changes) throw new AppError('RUN_NOT_FOUND');
  }

  #requireSession(id: string): SessionRow {
    const row = this.get(id);
    if (!row) throw new AppError('SESSION_NOT_FOUND');
    return row;
  }

  #requireEntry(sessionId: string, entryId: string): SessionEntry {
    const row = this.getEntry(sessionId, entryId);
    if (!row) throw new AppError('ENTRY_NOT_FOUND');
    return row;
  }
}
