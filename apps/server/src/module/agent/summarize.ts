import type { Agent, AgentMessage, StreamFn } from '@earendil-works/pi-agent-core';
import { normalizeContext } from '@earendil-works/pi-ai';
import { convertToLlm, serializeConversation } from '@earendil-works/pi-coding-agent';
import { AppError } from '../../platform/errors.js';
import { raceAbort } from '../../platform/race-abort.js';

type SummaryRequest = {
  model: Agent['state']['model']; stream: StreamFn; apiKey?: string;
  prompt: string; previousSummary?: string; history: AgentMessage[];
  maxTokens: number; sessionId: string; signal: AbortSignal;
};

export async function summarize({ model, stream, apiKey, prompt, previousSummary, history,
  maxTokens, sessionId, signal }: SummaryRequest) {
  signal.throwIfAborted();
  const content = JSON.stringify({ previousSummary, history: serializeConversation(convertToLlm(history)) });
  const context = normalizeContext({ systemPrompt: prompt,
    messages: [{ role: 'user', content, timestamp: Date.now() }] });
  const events = await raceAbort(Promise.resolve(stream(model, context, { apiKey, signal, maxTokens, sessionId })), signal);
  const reply = await raceAbort(events.result(), signal);
  signal.throwIfAborted();
  if (reply.stopReason !== 'stop' || reply.content.some(block => block.type === 'toolCall')) throw new AppError('SUMMARY_FAILED');
  const text = reply.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('');
  if (!text.trim()) throw new AppError('SUMMARY_FAILED');
  return text;
}
