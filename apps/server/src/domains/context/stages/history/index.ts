import { AppError } from '../../../../platform/errors.js';
import type { SessionService, SessionEntry } from '../../../sessions/index.js';

/** Visible body projection only; reasoning and tool requests are not history input. */
export type NarrativeHistoryMessage = { id: string; role: 'user' | 'assistant'; text: string; timestamp: number };

export function narrativeMessage(entry: SessionEntry): NarrativeHistoryMessage | null {
  if (entry.type !== 'message') return null;
  const message = entry.payload.message;
  if (!message || typeof message !== 'object' || Array.isArray(message) || message.role !== entry.role ||
    typeof message.content !== 'string' || typeof message.timestamp !== 'number' ||
    !Number.isFinite(message.timestamp) || message.timestamp < 0) throw new AppError('INVALID_NARRATIVE_HISTORY');
  if (entry.role === 'assistant' && !message.content.trim()) return null;
  return { id: entry.id, role: entry.role, text: message.content, timestamp: message.timestamp };
}

export function projectHistory(entries: readonly SessionEntry[]): NarrativeHistoryMessage[] {
  return entries.map(narrativeMessage).filter((item): item is NarrativeHistoryMessage => item !== null);
}

export function readHistoryAt(sessions: Pick<SessionService, 'getContextHistory'>, sessionId: string, throughEntryId: string | null, includeCurrentTurn = false) {
  const restored = throughEntryId === null ? null : sessions.getContextHistory(sessionId, throughEntryId, includeCurrentTurn);
  return {
    historyEntries: restored?.entries ?? [], scanMessages: restored?.scanMessages ?? [],
    summary: String(restored?.summary?.payload.summary ?? ''), summaryEntryId: restored?.summary?.id ?? null,
    summaryTimestamp: restored?.summary?.timestamp ?? 0,
    tokensBefore: Number(restored?.summary?.extData.tokensBefore ?? 0),
    runId: restored?.runId,
  };
}
