import { replayAssistant } from '../shared/transcript.js';
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { JsonObject, JsonValue } from '../infrastructure/database/connection.js';
import type { RequestMetrics } from '../domains/sessions/index.js';
import type { Services } from '../app/services.js';


export function storedMetrics(db: DatabaseSync, runId: string) {
  const row = db.prepare('SELECT metrics_json FROM runs WHERE id=?').get(runId);
  if (!row) throw new Error('Missing fixture run: ' + runId);
  return JSON.parse(String(row.metrics_json)) as { main: RequestMetrics | null; summaries: Record<string, RequestMetrics> };
}

type FixtureEntry = {
  id?: string; runId: string; role: 'user' | 'assistant' | null; type: 'message' | 'compaction'; payload: JsonObject;
  timestamp?: number; parentId?: string | null; state?: JsonValue[] | null;
  extData?: { summary?: { coveredThroughEntryId: string; sourceHash: string } };
};

// Construct persisted histories through the same opening, admission and settlement operations as a session.
export function seedMessage(services: Services, sessionId: string, input: FixtureEntry, db?: DatabaseSync) {
  const { sessions, cache } = services, session = sessions.require(sessionId);
  const id = input.id ?? randomUUID(), tip = session.tipEntryId;
  const parentId = input.parentId === undefined ? tip : input.parentId;
  const previous = tip ? sessions.getEntry(sessionId, tip) : null;
  const message = input.payload.message;
  const timestamp = input.timestamp ?? (message && typeof message === 'object' && !Array.isArray(message) ? Number(message.timestamp) : Date.now());
  const assistant = input.role === 'assistant' && message && typeof message === 'object' && !Array.isArray(message)
    && typeof message.content === 'string' ? replayAssistant(message.content, timestamp) : undefined;
  const entry = { id, parentId, timestamp, payload: assistant ? {message: assistant} : input.payload };
  if (input.type === 'compaction') {
    if (!previous) throw new Error('A fixture summary requires a parent');
    return sessions.appendSummary(sessionId, { id, parentId: previous.id, runId: previous.runId, text: String(input.payload.summary),
      coveredThroughEntryId: input.extData?.summary?.coveredThroughEntryId ?? previous.id,
      sourceHash: input.extData?.summary?.sourceHash ?? '0'.repeat(64), metrics: null });
  }
  if (input.role === 'assistant' && !tip) {
    sessions.createOpening(sessionId, input.runId, entry, input.state ?? []);
  } else {
    const retry = previous?.role === 'user' && previous.runId === input.runId && input.role === 'assistant';
    const runId = input.runId;
    const permit = cache.acquireRun({ sessionId, worldId: session.worldId, runId });
    try {
      if (retry) {
        // Join adjacent fixture entries into one historical run.
        if (!db) throw new Error('A paired history fixture requires its database');
        db.prepare("UPDATE runs SET status='running',finished_at=NULL,stop_reason=NULL WHERE id=?").run(runId);
      } else {
        const user = input.role === 'user' ? entry : {
          id: id + '-user', timestamp, parentId, payload: { message: { role: 'user', content: '继续', timestamp } },
        };
        sessions.beginRun(sessionId, runId, user, permit);
        if (input.role === 'user') {
          sessions.settleRun(permit, 'cancelled', null);
          cache.releaseRun(permit);
          if (input.state !== undefined) sessions.setRunState(sessionId, runId, input.state);
          return sessions.getEntry(sessionId, id)!;
        }
      }
      if (!assistant) throw new Error('Assistant fixture requires text');
      sessions.saveAssistant(permit, { id, message: assistant, parentId: sessions.require(sessionId).tipEntryId, status: 'complete' });
      sessions.settleRun(permit, null, null);
    } finally { cache.releaseRun(permit); }
    if (input.state !== undefined) sessions.setRunState(sessionId, runId, input.state);
  }
  return sessions.getEntry(sessionId, id)!;
}
