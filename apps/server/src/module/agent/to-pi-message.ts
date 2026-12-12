import type { AgentMessage } from '@earendil-works/pi-agent-core';

export type AgentInputMessage = AgentMessage | { role: 'system' | 'user' | 'assistant'; content: string; timestamp: number };

function isPiMessage(message: AgentInputMessage): message is AgentMessage {
  return message.role !== 'assistant' || 'api' in message;
}

export function toPiMessage(message: AgentInputMessage): AgentMessage {
  if (isPiMessage(message)) return message;
  return {
    role: 'assistant', content: [{ type: 'text', text: message.content }], timestamp: message.timestamp,
    api: 'replay', provider: 'sillyrealms', model: 'history', stopReason: 'stop',
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
  };
}
