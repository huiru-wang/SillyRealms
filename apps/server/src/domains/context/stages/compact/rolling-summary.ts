import type { SessionEntry } from '../../../sessions/index.js';

/** Only historical runs count towards the two protected turns. */
export function summaryBoundaries(entries: readonly SessionEntry[], boundaries: number[], pending?: string) {
  const suffixRuns = new Array<number>(entries.length + 1).fill(0);
  const ids = new Set<string>();
  for (let i = entries.length - 1; i >= 0; i--) {
    if (entries[i]!.runId !== pending) ids.add(entries[i]!.runId);
    suffixRuns[i] = ids.size;
  }
  return boundaries.filter(count => suffixRuns[count]! >= 2);
}
