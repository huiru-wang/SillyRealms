import { replayAssistant } from '../shared/transcript.js';
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { JsonObject } from '../infrastructure/database/connection.js';
import type { Services } from '../app/services.js';
import {emptyUsage} from '../domains/agent/index.js';

type FixtureEntry = {
  id?: string; runId: string; role: 'user' | 'assistant' | null; type: 'message' | 'compaction'; payload: JsonObject;
  timestamp?: number; parentId?: string | null;
  extData?: { summary?: { coveredThroughEntryId: string; sourceHash: string } };
};

// Construct persisted histories through the same opening, admission and settlement operations as a session.
export function seedMessage(services: Services, sessionId: string, input: FixtureEntry, db?: DatabaseSync) {
  const target = {sessionId,threadId:"main"};
  const { sessions, threads, cache } = services, session = sessions.require(sessionId);
  const id = input.id ?? randomUUID(), tip = session.tipEntryId;
  const parentId = input.parentId === undefined ? tip : input.parentId;
  const previous = tip ? threads.getEntry(target, tip) : null;
  const message = input.payload.message;
  const timestamp = input.timestamp ?? (message && typeof message === 'object' && !Array.isArray(message) ? Number(message.timestamp) : Date.now());
  const assistant = input.role === 'assistant' && message && typeof message === 'object' && !Array.isArray(message)
    && typeof message.content === 'string' ? replayAssistant(message.content, timestamp) : undefined;
  const entry = { id, parentId, timestamp, payload: assistant ? {message: assistant} : input.payload };
  if (input.type === 'compaction') {
    if (!previous) throw new Error('A fixture summary requires a parent');
    return threads.appendSummary(target, { id, parentId: previous.id, runId: previous.runId, text: String(input.payload.summary),
      coveredThroughEntryId: input.extData?.summary?.coveredThroughEntryId ?? previous.id,
      firstKeptEntryId:null,tokensBefore:0 });
  }
  if (input.role === 'assistant' && !tip) {
    sessions.createOpening(sessionId, input.runId, entry);
  } else {
    const retry = previous?.role === 'user' && previous.runId === input.runId && input.role === 'assistant';
    const runId = input.runId;
    const permit = cache.acquireRun({ ...target, worldId: session.worldId, runId });
    try {
      if (retry) {
        // Join adjacent fixture entries into one historical run.
        if (!db) throw new Error('A paired history fixture requires its database');
        db.prepare("UPDATE runs SET status='running',finished_at=NULL,stop_reason=NULL WHERE id=?").run(runId);
      } else {
        const user = input.role === 'user' ? entry : {
          id: id + '-user', timestamp, parentId, payload: { message: { role: 'user', content: '继续', timestamp } },
        };
        threads.beginRun(permit, session.runtimeConfig.agentId, user);
        if (input.role === 'user') {
          threads.settleRun(permit, 'cancelled', {usage:emptyUsage()});
          cache.releaseRun(permit);
          return threads.getEntry(target, id)!;
        }
      }
      if (!assistant) throw new Error('Assistant fixture requires text');
      threads.saveAssistant(permit, { id, message: assistant, parentId: sessions.require(sessionId).tipEntryId, status: 'complete' });
      threads.settleRun(permit, null, {usage:emptyUsage()});
    } finally { cache.releaseRun(permit); }
  }
  return threads.getEntry(target, id)!;
}
