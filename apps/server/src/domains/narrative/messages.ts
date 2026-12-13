import type { AgentMessage } from '@earendil-works/pi-agent-core';
import { toPiMessage } from '../../module/agent/to-pi-message.js';
import type { PreparedSessionMessages } from '../context/index.js';
import type { ContextActivation, LoadedMaterial } from '../sessions/index.js';

type MaterialRef = Pick<LoadedMaterial, 'role' | 'materialId'>;

export function requestActivation(messages: readonly AgentMessage[], resident: ContextActivation,
  materialRefs: ReadonlyMap<AgentMessage, MaterialRef>): ContextActivation {
  const lorebook = new Set(resident.lorebook), characters = new Set(resident.characters);
  function include({ role, materialId }: MaterialRef) {
    (role === 'character' ? characters : lorebook).add(materialId);
  }
  for (const message of messages) {
    const ref = materialRefs.get(message);
    if (ref) include(ref);
    if (message.role === 'toolResult' && message.toolName === 'read_materials' && !message.isError && Array.isArray(message.details)) {
      for (const material of message.details) include(material);
    }
  }
  return { lorebook: [...lorebook], characters: [...characters] };
}

export function sessionTranscript(prepared: PreparedSessionMessages, materialIds: string[]) {
  const entries = new Map<AgentMessage, string>();
  const materialRefs = new Map<AgentMessage, MaterialRef>();
  let materialIndex = 0;
  const messages = prepared.rows.map(row => {
    const message: AgentMessage = row.source === 'summary'
      ? { role: 'compactionSummary', summary: String(row.message.content), timestamp: row.message.timestamp, tokensBefore: row.tokensBefore ?? 0 }
      : toPiMessage(row.message);
    const id = row.entryId ?? (row.source === 'material' ? materialIds[materialIndex++] : undefined);
    if (id && row.source !== 'summary') entries.set(message, id);
    if (row.material) materialRefs.set(message, row.material);
    return message;
  });
  return { messages, entries, materialRefs };
}
