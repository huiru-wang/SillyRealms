import { z } from 'zod';

export const materialRefSchema = z.strictObject({
  kind: z.enum(['character','lorebook']), id: z.string().refine(id => !!id.trim()),
});
export type MaterialRef = z.infer<typeof materialRefSchema>;

export function materialRefs(message: { toolName: string; isError: boolean; details?: unknown }): MaterialRef[] {
  if (message.toolName !== 'read_materials' || message.isError) return [];
  return z.array(materialRefSchema).parse(message.details);
}

/** Authored text has no provider or billable generation. */
export function replayAssistant(text: string, timestamp: number) {
  return {
    role: 'assistant' as const, content: [{ type: 'text' as const, text }], timestamp,
    api: 'replay', provider: 'sillyrealms', model: 'history', stopReason: 'stop' as const,
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
  };
}

type Block = { type: string; text?: unknown; thinking?: unknown; redacted?: unknown };
export function visibleText(content: string | readonly Block[], suffix = '') {
  if (typeof content === 'string') return content;
  return content.flatMap(b => b.type === 'text' && typeof b.text === 'string' ? [b.text] : []).join('') + suffix;
}

export function publicThinking(blocks: readonly Block[]) {
  return blocks.flatMap(b => b.type === 'thinking' && !b.redacted && typeof b.thinking === 'string'
    ? [b.thinking] : []).join('');
}

export function invalidCallIds(calls: readonly { id: string }[]) {
  return calls.some(c => !c.id.trim()) || new Set(calls.map(c => c.id)).size !== calls.length;
}

export function toolLabel(name: string) {
  return name === 'read_materials' ? '读取世界资料' : '工具调用';
}

/** Failed tool-call batches are excluded both when rendering and when checking a compaction boundary. */
export function excludedAssistant(entry: {
  extData: { invalidCalls?: boolean; unfinalized?: boolean };
  payload: { message: { content: readonly Block[]; stopReason: string } };
}) {
  const { content, stopReason } = entry.payload.message;
  return Boolean(entry.extData.invalidCalls || (content.some(b => b.type === 'toolCall') &&
    (entry.extData.unfinalized || stopReason === 'error' || stopReason === 'aborted')));
}
