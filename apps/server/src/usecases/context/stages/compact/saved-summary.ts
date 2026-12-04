import { createHash } from 'node:crypto';
import type { SessionEntry } from '../../../../modules/sessions/service.js';
import { historyBoundaries } from '../history/index.js';

export function sourceHash(entries: readonly SessionEntry[]): string {
  return createHash('sha256').update(JSON.stringify(entries.filter(entry => entry.type === 'message').map(entry => ({
    id: entry.id, seq: entry.seq, runId: entry.runId, role: entry.role,
    content: (entry.payload.message as { content: string }).content,
  })))).digest('hex');
}

export type SavedSummary = { text: string; coveredCount: number };
export function readSummary(entries: readonly SessionEntry[], messages: readonly SessionEntry[], maxCoveredCount = messages.length): SavedSummary | null {
  // Reply assist reads its own full history. A chained receipt covers the prefix only if its parent did too.
  const boundaries = new Set(historyBoundaries(messages));
  const indexes = new Map(messages.map((entry, index) => [entry.id, index]));
  const coverage = new Map<string, number>();
  let latest: SavedSummary | null = null;
  for (const entry of entries) {
    if (entry.type !== 'compaction' || typeof entry.payload.summary !== 'string' || !entry.payload.summary.trim()) continue;
    const meta = entry.extData.summary;
    if (!meta || typeof meta !== 'object' || Array.isArray(meta) || typeof meta.coveredThroughEntryId !== 'string') continue;
    const end = (indexes.get(meta.coveredThroughEntryId) ?? -1) + 1;
    const start = meta.previousSummaryEntryId === undefined ? 0 : coverage.get(String(meta.previousSummaryEntryId));
    if (start === undefined || end <= start || end > maxCoveredCount || !boundaries.has(end) || messages[end - 1]!.seq >= entry.seq) continue;
    if (meta.sourceHash !== sourceHash(messages.slice(start, end))) continue;
    coverage.set(entry.id, end);
    latest = { text: entry.payload.summary, coveredCount: end };
  }
  return latest;
}
