import { AppError } from '../../platform/errors.js';
import type { AgentMessage } from '@earendil-works/pi-agent-core';
import { toPiMessage } from '../../module/agent/to-pi-message.js';
import type { PreparedSessionMessages } from '../context/index.js';
import { materialRefs, type MaterialRef } from '../../shared/transcript.js';
import type { ContextActivation } from '../sessions/index.js';

export function requestActivation(messages: readonly AgentMessage[], resident: ContextActivation,
  keywordRefs: ReadonlyMap<AgentMessage, MaterialRef>): ContextActivation {
  const lorebook = new Set(resident.lorebook), characters = new Set(resident.characters);
  function include({ kind, id }: MaterialRef) {
    (kind === 'character' ? characters : lorebook).add(id);
  }
  for (const message of messages) {
    const ref = keywordRefs.get(message);
    if (ref) include(ref);
    if (message.role === 'toolResult') for (const ref of materialRefs(message)) include(ref);
  }
  return { lorebook: [...lorebook], characters: [...characters] };
}

export function sessionTranscript(prepared: PreparedSessionMessages, materialIds?: string[]) {
  const entries = new Map<AgentMessage, string>();
  const materialRefs = new Map<AgentMessage, MaterialRef>();
  let materialIndex = 0;
  const messages = prepared.rows.map(row => {
    const message: AgentMessage = row.source === 'summary'
      ? { role: 'compactionSummary', summary: String(row.message.content), timestamp: row.message.timestamp, tokensBefore: row.tokensBefore ?? 0 }
      : toPiMessage(row.message);
    const id = row.entryId ?? (row.source === 'material' && materialIds ? materialIds[materialIndex++] : undefined);
    if (id && row.source !== 'summary') entries.set(message, id);
    if (row.material) materialRefs.set(message, row.material);
    return message;
  });
  if (materialIds && materialIndex !== materialIds.length) throw new AppError('INVALID_NARRATIVE_HISTORY');
  return { messages, entries, materialRefs };
}
