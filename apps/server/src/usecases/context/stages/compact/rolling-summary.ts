import { AppError } from '../../../../errors.js';
import type { SessionEntry } from '../../../../modules/sessions/service.js';

/** Select a whole-run prefix while protecting the last five historical runs and the pending input. */
export function summaryBoundary(entries: readonly SessionEntry[], boundaries: number[], pending: string | undefined,
  remaining: (cut: number) => number, reserve: number, target: number): number {
  // Precompute suffix run counts so coverage selection remains linear even for long histories.
  const suffixRuns = new Array<number>(entries.length + 1).fill(0);
  const ids = new Set<string>();
  for (let i = entries.length - 1; i >= 0; i--) {
    if (entries[i]!.runId !== pending) ids.add(entries[i]!.runId);
    suffixRuns[i] = ids.size;
  }
  const legal = boundaries.filter(count => suffixRuns[count]! >= 5);
  const cut = legal.find(count => remaining(count) + reserve <= target) ?? legal.at(-1);
  if (cut === undefined) throw new AppError('SUMMARY_CAPACITY_EXCEEDED');
  return cut;
}
