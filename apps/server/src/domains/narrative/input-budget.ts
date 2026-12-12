import { createHash } from 'node:crypto';
import type { AgentMessage } from '@earendil-works/pi-agent-core';
import { convertToLlm, estimateTokens } from '@earendil-works/pi-coding-agent';
import type { RequestMetrics } from '../sessions/index.js';

// Pi estimates text in UTF-16 units. Count additional UTF-8 bytes for multibyte
// text when the provider has not measured the exact rendered request prefix.
function messageEstimate(message: AgentMessage) {
  const wire = convertToLlm([message]);
  return wire.reduce((sum, item) => {
    const text = JSON.stringify(item.content);
    return sum + estimateTokens(item) + Math.ceil((Buffer.byteLength(text) - text.length) / 4);
  }, 0);
}

export function createInputMeter(entries: Map<AgentMessage, string>, model: { provider: string; id: string }) {
  const sizes = new WeakMap<AgentMessage, number>();
  function size(message: AgentMessage) {
    const cached = sizes.get(message);
    if (cached !== undefined) return cached;
    const tokens = messageEstimate(message);
    sizes.set(message, tokens);
    return tokens;
  }
  function digest(messages: AgentMessage[]) {
    // Timestamps and provider usage describe storage, not model-visible input.
    const hash = createHash('sha256');
    for (const message of convertToLlm(messages)) {
      const body = { ...message, timestamp: undefined };
      if (body.role === 'assistant') {
        hash.update(JSON.stringify([body.role, body.provider, body.model, body.api, body.content]));
      } else hash.update(JSON.stringify(body));
      hash.update('\n');
    }
    return hash.digest('hex');
  }
  function baseline(messages: AgentMessage[]) {
    const last = messages.filter(message => entries.has(message)).at(-1);
    return last && { throughEntryId: entries.get(last)!, digest: digest(messages) };
  }
  function estimate(messages: AgentMessage[], metrics?: RequestMetrics | null) {
    const raw = messages.reduce((sum, message) => sum + size(message), 0);
    const request = metrics?.requests.at(-1), context = metrics?.context;
    const anchor = context?.baseline;
    if (!request?.usage || request.modelId !== model.id || request.provider !== model.provider ||
        request.requestId !== context?.requestId || !anchor) return raw;
    const through = messages.findIndex(message => entries.get(message) === anchor.throughEntryId);
    if (through < 0) return raw;
    const prefix = messages.filter((message, i) => i <= through || !entries.has(message));
    if (digest(prefix) !== anchor.digest) return raw;
    return request.usage.inputTokens + raw - prefix.reduce((sum, message) => sum + size(message), 0);
  }
  return { size, baseline, estimate };
}
export type InputMeter = ReturnType<typeof createInputMeter>;
