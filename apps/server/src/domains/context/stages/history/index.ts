import type { AgentMessage } from '@earendil-works/pi-agent-core';
import { AppError } from '../../../../platform/errors.js';
import type { SessionEntry } from '../../../threads/index.js';
import { toPiMessage } from '../../../agent/index.js';
import { renderHistory } from '../render/index.js';

export type Unit = { messages: AgentMessage[]; firstId: string; lastId: string };
function invalid(): never {
  throw new AppError('INVALID_NARRATIVE_HISTORY');
}

// Entry kinds and persisted batch references are authoritative. Never split a
// material/input group or an assistant/tool group at a page boundary.
function* entryGroups(pages: Iterable<readonly SessionEntry[]>): Generator<Unit> {
  let open: Unit | undefined;
  let remaining: Set<string> | undefined;
  const excluded = new Set<string>();
  for (const page of pages) {
    for (const entry of page) {
      if (entry.type === 'compaction') continue;
      if (entry.role === 'assistant') excluded.clear();
      const row = renderHistory([entry], excluded)[0];
      if (!row) continue;
      const message = toPiMessage(row.message);
      if (entry.role === 'toolResult') {
        if (
          !open ||
          entry.extData.tool.assistantEntryId !== open.firstId ||
          !remaining?.delete(entry.payload.message.toolCallId)
        )
          invalid();
      } else if (remaining) invalid();
      if (!open) open = { messages: [], firstId: entry.id, lastId: entry.id };
      open.messages.push(message);
      open.lastId = entry.id;
      if (entry.type === 'material') continue;
      if (entry.role === 'assistant') {
        const calls = entry.payload.message.content.filter((c) => c.type === 'toolCall').map((c) => c.id);
        if (calls.length) remaining = new Set(calls);
      }
      if (remaining?.size) continue;
      yield open;
      open = undefined;
      remaining = undefined;
    }
  }
  if (open) invalid();
}

// When the last cut covered tools but retained their earlier input, the next
// cut must advance past the old boundary. Compress that input with the next
// complete group, never by itself (which would resurrect covered tools).
export function* historyUnits(pages: Iterable<readonly SessionEntry[]>, retainedInputId?: string): Generator<Unit> {
  let retained: Unit | undefined;
  for (const group of entryGroups(pages)) {
    if (group.lastId === retainedInputId) {
      retained = group;
      continue;
    }
    if (retained) {
      yield { firstId: retained.firstId, lastId: group.lastId, messages: [...retained.messages, ...group.messages] };
      retained = undefined;
    } else yield group;
  }
  if (retained) invalid();
}
