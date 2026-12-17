import type { AgentMessage } from '@earendil-works/pi-agent-core';
import type { AgentRequest } from '@sillyrealms/sdk/agent-contract';
import { AppError } from '../../../platform/errors.js';
import { renderHistory, type RenderedMessage } from '../../context/index.js';
import type { Checkpoint } from '../run.js';
import type { ThreadService } from '../service.js';

// A range ends at an omitted segment, a dynamic template, or a summary.
// Replay resolves only these ranges and the one final assistant message.
export function checkpoint(
  messages: AgentMessage[],
  entries: Map<AgentMessage, string>,
  templates: Map<AgentMessage, RenderedMessage>,
  window: Checkpoint['window'],
): Checkpoint {
  const parts: Checkpoint['parts'] = [];
  let range: { from: string; through: string } | undefined;
  for (const message of messages) {
    const id = entries.get(message);
    if (id) {
      if (!range || id === window.firstKeptEntryId || id === window.retainedInputEntryId) {
        range = { from: id, through: id };
        parts.push(range);
      } else range.through = id;
      if (id === window.retainedInputEntryId) range = undefined;
      continue;
    }
    range = undefined;
    if (message.role === 'compactionSummary' && window.compactionId) {
      parts.push({ summary: window.compactionId });
      continue;
    }
    // Pi inserts tool declarations into the live request. Never lend those declarations.
    if (message.role === 'system' && !message.content) continue;
    const original = templates.get(message)?.message ?? (message.role === 'system' ? message : undefined);
    if (!original || original.role === 'toolResult' || typeof original.content !== 'string')
      throw new AppError('INVALID_NARRATIVE_HISTORY');
    parts.push({ role: original.role, text: original.content });
  }
  return { window, parts };
}

export function resolveContext(threads: ThreadService, context: AgentRequest['context']): RenderedMessage[] {
  if (!context) return [];
  if ('messages' in context)
    return context.messages.map((message) => ({ source: 'history', message: { ...message, timestamp: 0 } }));
  const { threadId, runId } = context;
  const { reply, parts } = threads.source(threadId, runId);
  const rows: RenderedMessage[] = [];
  for (const part of parts) {
    if ('from' in part) {
      const range = threads.range(threadId, part.from, part.through);
      if (range[0]?.id !== part.from || range.at(-1)?.id !== part.through) throw new AppError('CONTEXT_UNAVAILABLE');
      rows.push(...renderHistory(range));
    } else if ('summary' in part) {
      const entry = threads.getEntry(threadId, part.summary);
      if (entry?.type !== 'compaction') throw new AppError('CONTEXT_UNAVAILABLE');
      rows.push({
        source: 'summary',
        entryId: entry.id,
        tokensBefore: Number(entry.extData.tokensBefore),
        message: { role: 'system', content: entry.payload.summary, timestamp: entry.timestamp },
      });
    } else rows.push({ source: 'system', message: { role: part.role, content: part.text, timestamp: 0 } });
  }
  rows.push(...renderHistory([reply]));
  return rows.map((row) => {
    const message = row.message;
    if (message.role !== 'assistant' || !('api' in message)) return row;
    return { ...row, message: { ...message, content: message.content.filter((block) => block.type !== 'thinking') } };
  });
}
