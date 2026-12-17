import type { Agent } from '@earendil-works/pi-agent-core';
import { normalizeContext, type Message } from '@earendil-works/pi-ai';
import type { GenerationOptions } from '@sillyrealms/sdk/agent-contract';
import { AppError } from '../../platform/errors.js';
import { raceAbort } from '../../platform/race-abort.js';
import { replayAssistant, visibleText } from '../../shared/transcript.js';
import { providerErrorCode } from '../models/index.js';
import { effectiveAgentOptions, checkAgentPayload } from './options.js';
import { measuredStream, type ExecutionStats } from './usage.js';

type Request = {
  agent: Agent;
  messages: readonly { role: 'system' | 'user' | 'assistant'; content: string }[];
  signal: AbortSignal;
  stats: ExecutionStats;
  options?: GenerationOptions;
  onDelta?: (text: string, kind: 'text' | 'thinking') => void;
};

/** Direct provider call, never routed through Agent.prompt or a tool loop. */
export async function complete({ agent, messages, signal, stats, options, onDelta }: Request) {
  signal.throwIfAborted();
  const model = agent.state.model;
  const effective = effectiveAgentOptions(model, {
    ...options,
    maxOutputTokens: options?.maxOutputTokens ?? model.maxTokens,
  });
  if (!messages.length) throw new AppError('INVALID_REQUEST');
  // Pi's default transcript normalizer folds later system messages into the
  // leading prompt. Only pass these to adapters with native support.
  const midSystem =
    model.compat &&
    'supportsMidConvoSystemMessages' in model.compat &&
    model.compat.supportsMidConvoSystemMessages === true;
  const input: Message[] = messages.map(({ role, content }, index) => {
    if (typeof content !== 'string' || !['system', 'user', 'assistant'].includes(role))
      throw new AppError('INVALID_REQUEST');
    if (role === 'assistant') return replayAssistant(content, 0);
    if (role === 'system' && index && !midSystem) throw new AppError('MODEL_CAPABILITY_UNSUPPORTED');
    return { role, content, timestamp: 0 };
  });
  const apiKey = await raceAbort(Promise.resolve(agent.getApiKey?.(model.provider)), signal);
  let overflow = false;
  let payloadError: unknown;
  const stream = measuredStream(agent.streamFunction, stats, undefined, () => {
    overflow = true;
  });
  const events = await raceAbort(
    Promise.resolve(
      stream(model, normalizeContext({ messages: input }), {
        apiKey,
        signal,
        maxTokens: effective.maxOutputTokens,
        temperature: effective.temperature,
        reasoning: effective.thinkingLevel === 'off' ? undefined : effective.thinkingLevel,
        onPayload(payload) {
          try {
            checkAgentPayload(model.api, payload, effective);
          } catch (error) {
            payloadError = error;
            throw error;
          }
        },
      }),
    ),
    signal,
  );
  const consume = async () => {
    for await (const event of events) {
      signal.throwIfAborted();
      if (event.type === 'text_delta') onDelta?.(event.delta, 'text');
      if (event.type === 'thinking_delta') {
        const block = event.partial.content[event.contentIndex];
        if (block?.type === 'thinking' && !block.redacted) onDelta?.(event.delta, 'thinking');
      }
    }
    return events.result();
  };
  const reply = await raceAbort(consume(), signal);
  signal.throwIfAborted();
  if (payloadError) throw payloadError;
  if (reply.stopReason === 'aborted') throw new AppError('RUN_STOPPED');
  if (reply.stopReason === 'error')
    throw new AppError(overflow ? 'PROVIDER_CONTEXT_WINDOW_EXCEEDED' : providerErrorCode(reply));
  if (reply.content.some((x) => x.type === 'toolCall') || !['stop', 'length'].includes(reply.stopReason))
    throw new AppError('MODEL_OUTPUT_INVALID');
  const text = visibleText(reply.content);
  if (reply.stopReason === 'stop' && !text.trim()) throw new AppError('MODEL_OUTPUT_INVALID');
  return {
    text,
    finishReason: reply.stopReason === 'length' ? ('length' as const) : ('stop' as const),
    usage: stats.usage,
  };
}
