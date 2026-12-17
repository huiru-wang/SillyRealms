import { AppError } from '../../../platform/errors.js';
import type { AgentMessage } from '@earendil-works/pi-agent-core';
import { toPiMessage } from '../../../module/agent/to-pi-message.js';
import type { PreparedSessionMessages } from '../../context/index.js';
export function sessionTranscript(prepared: Pick<PreparedSessionMessages, 'rows'>, materialIds?: string[]) {
  const entries = new Map<AgentMessage, string>();
  let materialIndex = 0;
  const messages = prepared.rows.map((row) => {
    const message: AgentMessage =
      row.source === 'summary'
        ? {
            role: 'compactionSummary',
            summary: String(row.message.content),
            timestamp: row.message.timestamp,
            tokensBefore: row.tokensBefore ?? 0,
          }
        : toPiMessage(row.message);
    const id = row.entryId ?? (row.source === 'material' && materialIds ? materialIds[materialIndex++] : undefined);
    if (id && row.source !== 'summary') entries.set(message, id);
    return message;
  });
  if (materialIds && materialIndex !== materialIds.length) throw new AppError('INVALID_NARRATIVE_HISTORY');
  return { messages, entries };
}
