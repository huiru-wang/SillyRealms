import type { ThreadHistoryReader } from '../../../threads/index.js';

export function readHistoryAt(threads: ThreadHistoryReader, threadId: string, throughEntryId: string | null, strategyKey?: string) {
  const restored = throughEntryId === null ? null : threads.getContextHistory(threadId, throughEntryId, strategyKey);
  return {
    historyEntries: restored?.entries ?? [], scanMessages: restored?.scanMessages ?? [],
    summary: String(restored?.summary?.payload.summary ?? ''), summaryEntryId: restored?.summary?.id ?? null,
    summaryTimestamp: restored?.summary?.timestamp ?? 0,
    tokensBefore: Number(restored?.summary?.extData.tokensBefore ?? 0),
    runId: restored?.runId, window: restored?.window,
  };
}
