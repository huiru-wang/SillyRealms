import { visibleText } from '../../../../shared/transcript.js';
import type { SessionService, SessionEntry } from '../../../sessions/index.js';

/** Visible body projection only; reasoning and tool requests are not history input. */
export type NarrativeHistoryMessage = { id: string; role: 'user' | 'assistant'; text: string; timestamp: number };

export function narrativeMessage(entry: SessionEntry): NarrativeHistoryMessage | null {
  if (entry.role !== 'user' && entry.role !== 'assistant') return null;
  const text = visibleText(entry.payload.message.content,
    entry.role === 'assistant' ? entry.extData.partialDisplay?.textSuffix : undefined);
  if (entry.role === 'assistant' && !text.trim()) return null;
  return { id: entry.id, role: entry.role, text, timestamp: entry.timestamp };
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
