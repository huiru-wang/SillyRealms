import { excludedAssistant } from '../../../../shared/transcript.js';
import type { AssistantMessage, ToolResultMessage, UserMessage } from '@earendil-works/pi-ai';
import { escapeUTF8 } from 'entities';
import type { LoadedMaterial } from '../../../sessions/index.js';
import type { SessionEntry } from '../../../sessions/index.js';
import type { MessageSource } from '../../diagnostics.js';

export type RenderedMessage = {
  message:
    | { role: 'system' | 'user' | 'assistant'; content: string; timestamp: number }
    | AssistantMessage
    | ToolResultMessage
    | UserMessage;
  source: MessageSource;
  material?: Pick<LoadedMaterial, 'kind' | 'id'>;
  entryId?: string;
  runId?: string;
  tokensBefore?: number;
};
export function materialMessage({ kind, id, text }: LoadedMaterial, timestamp: number): RenderedMessage {
  const content = `<material kind="${kind}" id="${escapeUTF8(id)}">\n${escapeUTF8(text)}\n</material>`;
  return { source: 'material', material: { kind, id }, message: { role: 'user', content, timestamp } };
}

export function renderHistory(entries: readonly SessionEntry[], excluded = new Set<string>()): RenderedMessage[] {
  const messages: RenderedMessage[] = [];
  for (const entry of entries) {
    if (entry.type === 'material') {
      const material = { ...entry.payload.details[0], text: entry.payload.text };
      messages.push({ ...materialMessage(material, entry.timestamp), entryId: entry.id, runId: entry.runId });
      continue;
    }
    if (entry.type !== 'message') continue;
    if (entry.role === 'assistant' && excludedAssistant(entry)) {
      excluded.add(entry.id);
      continue;
    }
    if (entry.role === 'toolResult' && excluded.has(entry.extData.tool.assistantEntryId)) continue;
    messages.push({
      source: 'history',
      entryId: entry.id,
      runId: entry.runId,
      message: entry.payload.message as UserMessage | AssistantMessage | ToolResultMessage,
    });
  }
  return messages;
}
