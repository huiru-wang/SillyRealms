import { randomUUID } from 'node:crypto';
import { AppError } from '../../errors.js';
import { captureContext } from './capture.js';
import { createCandidateEvaluator } from './candidate.js';
import { compactHistory } from './stages/compact/index.js';
import { sourceHash } from './stages/compact/saved-summary.js';
import type { ContextDependencies, ContextFailure, ContextProgress, PrepareContextInput, PreparedContext, SummaryReceipt } from './types.js';

function failure(error: unknown): ContextFailure {
  if (error === 'summary_failed') return { code: 'SUMMARY_FAILED' };
  if (error === 'summary_capacity_exceeded') return { code: 'SUMMARY_CAPACITY_EXCEEDED' };
  if (!(error instanceof AppError)) return { code: 'INTERNAL_ERROR' };
  const sourceError = error.code === 'INVALID_NARRATIVE_TEMPLATE' || error.code === 'INVALID_NARRATIVE_STATE';
  return { code: error.code, ...(sourceError && error.detail ? { detail: error.detail } : {}) };
}
const assertRunning = (signal: AbortSignal) => {
  if (signal.aborted) throw new AppError('RUN_STOPPED');
};

/** Capture before the first await; all stages and summary persistence stay behind this entry. */
export async function prepareContext(dependencies: ContextDependencies, input: PrepareContextInput): Promise<PreparedContext> {
  const receipt: { parentEntryId: string | null; summary?: SummaryReceipt } = { parentEntryId: null };
  const notify = (progress: ContextProgress) => {
    try { input.onProgress?.(progress); } catch { /* Progress transport cannot erase a committed summary. */ }
  };
  try {
    const snapshot = captureContext(dependencies, input.sessionId);
    receipt.parentEntryId = snapshot.session.tipEntryId;
    // All later work uses this snapshot, even if a caller does not hold a narrative run lock.
    await Promise.resolve();
    assertRunning(input.signal);
    const model = dependencies.modelClient.resolve(snapshot.modelConfig.providerId, snapshot.modelConfig.modelId);
    const evaluateCandidate = createCandidateEvaluator(snapshot, model, dependencies.state, input.signal);
    const result = await compactHistory({
      historyEntries: snapshot.historyEntries, contextStrategy: snapshot.preset.config.contextStrategy,
    }, model, evaluateCandidate, async request => {
      dependencies.modelClient.assertMessageOrder(model, request.messages);
      return dependencies.summarize({
        ...request, model, credentialRef: snapshot.modelConfig.credentialRef, signal: input.signal,
        modelParameters: snapshot.preset.config.modelParameters,
        onStarted: () => notify({ type: 'summary_started' }),
      });
    }, input.signal);
    assertRunning(input.signal);
    if (result.summaryDraft) {
      const draft = result.summaryDraft;
      let entry;
      try {
        const tip = snapshot.historyEntries.at(-1);
        if (!tip || dependencies.sessions.require(input.sessionId).tipEntryId !== tip.id ||
          sourceHash(dependencies.sessions.getHistory(input.sessionId)) !== sourceHash(snapshot.historyEntries)) {
          throw new AppError('TIP_CONFLICT');
        }
        entry = dependencies.sessions.appendSummary(input.sessionId, {
          id: randomUUID(), parentId: tip.id, runId: tip.runId, text: draft.text, metrics: draft.metrics,
          coveredThroughEntryId: draft.coveredThroughEntryId, sourceHash: draft.sourceHash,
        }, input.writePermit);
      } catch (error) {
        if (error instanceof AppError && (error.code === 'TIP_CONFLICT' || error.code === 'SESSION_NOT_FOUND')) throw error;
        throw new AppError('MESSAGE_PERSIST_FAILED');
      }
      receipt.parentEntryId = entry.id;
      receipt.summary = { entryId: entry.id, metrics: draft.metrics };
      notify({ type: 'summary_saved', entryId: entry.id });
    }
    // Cancellation or a late preparation failure must retain the already committed receipt.
    assertRunning(input.signal);
    if (result.failure !== undefined) return { ...receipt, ok: false, failure: failure(result.failure) };
    dependencies.modelClient.assertMessageOrder(model, result.compiled.messages);
    const { diagnostics, activation, ...request } = result.compiled;
    return { ...receipt, ok: true, activation, diagnostics, request: {
      ...request, model, credentialRef: snapshot.modelConfig.credentialRef,
    } };
  } catch (error) {
    return { ...receipt, ok: false, failure: failure(error) };
  }
}
