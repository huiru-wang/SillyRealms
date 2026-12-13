import type { Message, RunPage, StageEvent } from '../stage-contract.ts';

/** A snapshot may already include any prefix of the concurrently received SSE text. */
export function mergeOutput(page: RunPage, { data }: StageEvent<'run.delta'>): RunPage {
  const run = page.items.find(item => item.id === data.runId);
  if (!run) return page;
  const existing = run.messages.find(item => item.id === data.messageId);
  if (existing && existing.status !== 'streaming') return page;
  const previous = existing?.content ?? '';
  const { snapshot, delta } = data.messages[0];
  const previousThinking = existing?.reasoning_content ?? '';
  const reasoningOffset = data.reasoningOffset ?? 0;
  if (!snapshot && (data.offset > previous.length || reasoningOffset > previousThinking.length)) return page;
  const reasoning = snapshot ? snapshot.reasoning_content : previousThinking
    + (delta.reasoning_content ?? '').slice(previousThinking.length - reasoningOffset);
  const content = snapshot?.content ?? previous + delta.content.slice(previous.length - data.offset);
  const message: Message = { role: 'assistant', id: data.messageId, status: data.status, content,
    ...(reasoning && { reasoning_content: reasoning }), timestamp: existing?.timestamp ?? data.timestamp };
  const messages = existing ? run.messages.map(item => item.id === message.id ? message : item) : [...run.messages, message];
  return { ...page, items: page.items.map(item => item.id === run.id ? { ...item, messages } : item) };
}
