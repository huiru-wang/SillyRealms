import type { AssistantMessage, Message, ToolResultMessage } from '@earendil-works/pi-ai';

export function replay(message: AssistantMessage | ToolResultMessage | { role: 'system' | 'user' | 'assistant'; content: string; timestamp: number }): Message {
  if (message.role === 'toolResult') return message;
  if (message.role !== 'assistant') return { role: message.role, content: message.content, timestamp: message.timestamp };
  if ('api' in message) return message;
  return {
    role: 'assistant', content: [{ type: 'text', text: message.content }], timestamp: message.timestamp,
    api: 'replay', provider: 'sillyrealms', model: 'history', stopReason: 'stop',
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
  };
}
