import { AppError } from '../../../../errors.js';
import { recentAssistants } from '../model-notes/index.js';
import type { NoteEntry } from '../model-notes/types.js';
import type { Session, SessionService, SessionEntry } from '../../../../modules/sessions/service.js';

/** Visible body projection only; reasoning and tool requests are not history input. */
export type NarrativeHistoryMessage = { id: string; role: 'user' | 'assistant'; text: string; timestamp: number };

export function narrativeMessage(entry: SessionEntry): NarrativeHistoryMessage | null {
  if (entry.type === 'compaction') return null;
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

/** Only a trailing user turn moves to user.input; never reorder an answered user message. */
export function projectContextMessages(entries: readonly SessionEntry[]) {
  const history = projectHistory(entries);
  const last = [...entries].reverse().find(entry => entry.type === 'message');
  const input = last?.role === 'user' ? narrativeMessage(last) : null;
  return {
    history: input ? history.filter(message => message.id !== input.id) : history,
    inputText: input?.text ?? '', inputEntryId: input?.id ?? null,
  };
}

/** Legal prefix lengths: never split a run, including a run interleaved by manual appends. */
export function historyBoundaries(entries: readonly SessionEntry[]): number[] {
  const last = new Map<string, number>();
  entries.forEach((entry, index) => last.set(entry.runId, index));
  const boundaries = [0];
  let end = -1;
  entries.forEach((entry, index) => {
    end = Math.max(end, last.get(entry.runId)!);
    if (index === end) boundaries.push(index + 1);
  });
  return boundaries;
}

/** Restore only the adopted summary and its retained range, including the newly admitted input. */
export function restoreContextHistory(sessions: Pick<SessionService, 'getContextHistory' | 'getAssistantCapabilities'>, session: Session) {
  const restored = session.tipEntryId ? sessions.getContextHistory(session.id, session.tipEntryId) : null;
  const historyEntries: NoteEntry[] = restored?.entries ?? [];
  const recent = recentAssistants(historyEntries);
  const outputs = sessions.getAssistantCapabilities(session.id, recent.map(entry => entry.id));
  for (const entry of recent) entry.capabilities = outputs.get(entry.id)!;
  return {
    ...projectContextMessages(historyEntries), historyEntries,
    summary: String(restored?.summary?.payload.summary ?? ''), summaryEntryId: restored?.summary?.id ?? null,
  };
}
