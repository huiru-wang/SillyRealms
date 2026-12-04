import { AppError } from '../../../../errors.js';
import type { ModelInfo, ModelMessage } from '../../../../infrastructure/model/client.js';
import type { RequestMetrics } from '../../../../modules/sessions/service.js';
import type { ContextSnapshot } from '../capture/index.js';
import { contextBudget, summaryBudget } from './budget.js';
import { summaryBoundary } from './rolling-summary.js';
import { estimateInputTokens, messageOverheadTokens, messageTokens } from './estimate.js';
import { historyBoundaries, projectHistory } from '../history/index.js';
import { summaryMessage, type RenderedContext } from '../render/index.js';
import { sourceHash } from './saved-summary.js';
import { summaryRequest } from './summary-request.js';

export type SummaryRequest = { messages: ModelMessage[]; maxTokens: number };
export type SummaryOutcome = { ok: true; text: string; metrics: RequestMetrics | null } | { ok: false };
export type Summarize = (request: SummaryRequest) => Promise<SummaryOutcome>;
export type SummaryDraft = {
  text: string; previousSummaryEntryId?: string; coveredThroughEntryId: string; sourceHash: string; metrics: RequestMetrics | null;
};
type CompactResult = {
  initialInputTokens: number; fixedInputTokens: number; removedRuns: number;
  firstRunId: string | null; summaryEntryId: string | null; summaryDraft?: SummaryDraft;
  failure?: 'summary_failed' | 'summary_capacity_exceeded';
};

/** Change only the context node. Fixed nodes and activation are shared through final assembly. */
export async function compactHistory(snapshot: ContextSnapshot, rendered: RenderedContext,
  model: Pick<ModelInfo, 'contextWindow' | 'maxTokens'>, summarize: Summarize, signal: AbortSignal): Promise<CompactResult> {
  if (signal.aborted) throw new AppError('RUN_STOPPED');
  const policy = snapshot.preset.config.contextStrategy;
  const rolling = policy.strategy === 'rolling_summary';
  const { inputBudget, target } = contextBudget(snapshot.preset.config, model);
  const node = rendered.nodes.get('context')!;
  const entries = snapshot.historyEntries;
  const history = node.messages.filter(item => item.source === 'history');
  const costs = new Map(history.map(item => [item.entryId!, messageTokens(item.message)]));
  const prefix = [0];
  for (const item of entries) prefix.push(prefix[prefix.length - 1]! + (costs.get(item.id) ?? 0));
  const fixed = [...rendered.nodes.values()].filter(item => item !== node).flatMap(item => item.messages.map(row => row.message));
  const fixedInputTokens = estimateInputTokens(fixed);
  const base = fixedInputTokens + prefix[entries.length]!;
  const remaining = (cut: number) => base - prefix[cut]!;
  const oldSummary = node.messages.find(item => item.source === 'summary');
  const summaryTokens = oldSummary ? messageTokens(oldSummary.message) : 0;
  const costsBeforeCut = { initialInputTokens: base + summaryTokens, fixedInputTokens, removedRuns: 0 };
  const kept = { ...costsBeforeCut, firstRunId: entries[0]?.runId ?? null, summaryEntryId: rolling ? snapshot.summaryEntryId : null };
  if (!rolling) node.messages = history;
  if (base + (rolling ? summaryTokens : 0) < inputBudget) return kept;

  const pending = entries.at(-1)?.role === 'user' ? entries.at(-1)?.runId : undefined;
  const end = pending ? entries.findIndex(item => item.runId === pending) : entries.length;
  const boundaries = historyBoundaries(entries).filter(count => count > 0 && count <= end);
  let cut: number | undefined;
  let draft: SummaryDraft | undefined;
  if (rolling) {
    cut = summaryBoundary(entries, boundaries, pending, remaining, messageOverheadTokens + summaryBudget(model).maxTokens, target);
    const covered = entries.slice(0, cut);
    const request = summaryRequest(model, policy.summaryPrompt, snapshot.summary, projectHistory(covered));
    const result = await summarize(request);
    if (signal.aborted) throw new AppError('RUN_STOPPED');
    if (!result.ok || !result.text.trim()) return { ...kept, failure: 'summary_failed' };
    draft = {
      text: result.text, metrics: result.metrics, coveredThroughEntryId: covered.at(-1)!.id, sourceHash: sourceHash(covered),
      ...(snapshot.summaryEntryId ? { previousSummaryEntryId: snapshot.summaryEntryId } : {}),
    };
  } else {
    cut = boundaries.find(count => remaining(count) <= target)
      ?? boundaries.find(count => remaining(count) < inputBudget);
    if (cut === undefined) throw new AppError('CONTEXT_BUDGET_EXCEEDED');
  }
  const dropped = entries.slice(0, cut);
  const removed = new Set(dropped.map(item => item.id));
  const costsAfterCut = { ...costsBeforeCut, removedRuns: new Set(dropped.map(entry => entry.runId)).size };
  node.messages = history.filter(item => !removed.has(item.entryId!));
  if (draft) node.messages.unshift(summaryMessage(draft.text));
  const firstRunId = entries[cut]?.runId ?? null;
  if (draft && remaining(cut) + messageTokens(node.messages[0]!.message) >= inputBudget) {
    return { ...costsAfterCut, firstRunId, summaryEntryId: null, summaryDraft: draft, failure: 'summary_capacity_exceeded' };
  }
  return { ...costsAfterCut, firstRunId, summaryEntryId: null, ...(draft ? { summaryDraft: draft } : {}) };
}
