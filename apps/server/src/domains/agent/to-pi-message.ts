import { replayAssistant } from '../../shared/transcript.js';
import type { AgentMessage } from '@earendil-works/pi-agent-core';

export type AgentInputMessage =
  | AgentMessage
  | { role: 'system' | 'user' | 'assistant'; content: string; timestamp: number };

function isPiMessage(message: AgentInputMessage): message is AgentMessage {
  return message.role !== 'assistant' || 'api' in message;
}

export function toPiMessage(message: AgentInputMessage): AgentMessage {
  if (isPiMessage(message)) return message;
  return replayAssistant(message.content, message.timestamp);
}
