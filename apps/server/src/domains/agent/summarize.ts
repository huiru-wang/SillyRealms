import type { Agent, StreamFn } from '@earendil-works/pi-agent-core';
import { normalizeContext, type Message } from '@earendil-works/pi-ai';
import { AppError } from '../../platform/errors.js';
import { raceAbort } from '../../platform/race-abort.js';

type SummaryRequest = {
  model: Agent['state']['model'];
  stream: StreamFn;
  apiKey?: string;
  messages: Message[];
  maxTokens: number;
  sessionId: string;
  signal: AbortSignal;
};

export async function summarize({ model, stream, apiKey, messages, maxTokens, sessionId, signal }: SummaryRequest) {
  signal.throwIfAborted();
  const events = await raceAbort(
    Promise.resolve(stream(model, normalizeContext({ messages }), { apiKey, signal, maxTokens, sessionId })),
    signal,
  );
  const reply = await raceAbort(events.result(), signal);
  signal.throwIfAborted();
  if (reply.stopReason !== 'stop' || reply.content.some((block) => block.type === 'toolCall'))
    throw new AppError('SUMMARY_FAILED');
  const text = reply.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('');
  if (!text.trim()) throw new AppError('SUMMARY_FAILED');
  return text;
}
