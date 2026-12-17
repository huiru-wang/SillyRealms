import type { ToolView } from '@sillyrealms/sdk/tool-contract';
import { AppError } from '../../platform/errors.js';
import { publicThinking, toolLabel, visibleText } from '../../shared/transcript.js';
import { acceptedCalls, type ToolMeta } from './entry.js';
import type { SessionEntry } from './types.js';

export function publicMessage(entry: SessionEntry) {
  if (entry.role !== 'assistant' && entry.role !== 'user') throw new AppError('INVALID_ENTRY_TYPE');
  const { id, timestamp } = entry;
  if (entry.role === 'user')
    return {
      id,
      timestamp,
      role: entry.role,
      status: entry.status,
      content: visibleText(entry.payload.message.content),
    };
  const { partialDisplay } = entry.extData;
  const content = visibleText(entry.payload.message.content, partialDisplay?.textSuffix);
  const reasoning = publicThinking(entry.payload.message.content) + (partialDisplay?.thinkingSuffix ?? '');
  return {
    id,
    timestamp,
    role: entry.role,
    status: entry.status,
    content,
    ...(reasoning && { reasoning_content: reasoning }),
  };
}
export type RunMessage = ReturnType<typeof publicMessage>;

export function finishedTool(view: ToolView, resultEntryId: string, meta: ToolMeta): ToolView {
  return { ...view, status: meta.status, resultEntryId, label: meta.display.label, summary: meta.display.summary };
}

/** In declaration order, a pending batch may only occur at the end of an active run. */
export function projectTranscript(entries: readonly SessionEntry[]) {
  const messages: RunMessage[] = [],
    tools: ToolView[] = [];
  let next = 0;
  let calls: ReturnType<typeof acceptedCalls> = [];
  for (const entry of entries) {
    if (entry.role === 'toolResult') {
      const { tool } = entry.extData,
        result = entry.payload.message;
      const view = tools[next];
      if (
        !view ||
        view.assistantEntryId !== tool.assistantEntryId ||
        view.order !== tool.order ||
        view.toolCallId !== result.toolCallId ||
        calls[tool.order]?.name !== result.toolName
      )
        throw new AppError('INVALID_NARRATIVE_HISTORY');
      tools[next++] = finishedTool(view, entry.id, tool);
      continue;
    }
    if (next !== tools.length) throw new AppError('INVALID_NARRATIVE_HISTORY');
    const message = publicMessage(entry);
    if (message.role === 'user' || message.content || message.reasoning_content) messages.push(message);
    if (entry.role !== 'assistant') continue;
    calls = acceptedCalls(entry);
    for (const [order, call] of calls.entries()) {
      const afterMessageId = messages.at(-1)?.id;
      if (!afterMessageId) throw new AppError('INVALID_NARRATIVE_HISTORY');
      tools.push({
        assistantEntryId: entry.id,
        assistantSeq: entry.seq,
        order,
        toolCallId: call.id,
        afterMessageId,
        label: toolLabel(call.name),
        summary: '执行中',
        status: 'running',
      });
    }
  }
  return { messages, tools };
}
