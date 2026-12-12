import type { AgentMessage } from '@earendil-works/pi-agent-core';
import { toPiMessage } from '../../module/agent/to-pi-message.js';
import type { PreparedSessionMessages } from '../context/index.js';

export function sessionTranscript(prepared: PreparedSessionMessages, materialIds: string[]) {
  const entries = new Map<AgentMessage, string>();
  let materialIndex = 0;
  const messages = prepared.rows.map(row => {
    const message: AgentMessage = row.source === 'summary'
      ? { role: 'compactionSummary', summary: String(row.message.content), timestamp: row.message.timestamp, tokensBefore: row.tokensBefore ?? 0 }
      : toPiMessage(row.message);
    const id = row.entryId ?? (row.source === 'material' ? materialIds[materialIndex++] : undefined);
    if (id && row.source !== 'summary') entries.set(message, id);
    return message;
  });
  return { messages, entries };
}
