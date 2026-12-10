import { MODEL_STATE_PROMPT } from '../state/index.js';
import { randomUUID } from 'node:crypto';
import { AppError } from '../../platform/errors.js';
import { restoreContextHistory } from './stages/history/index.js';
import { captureContextSources } from './stages/capture/index.js';
import { selectContextMaterials } from './stages/activation/index.js';
import { renderContext, type RenderedNode } from './stages/render/index.js';
import { assembleContext } from './stages/assemble/index.js';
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
    const captured = captureContextSources(dependencies, input.sessionId);
    const snapshot = { ...captured, ...restoreContextHistory(dependencies.sessions, captured.session) };
    receipt.parentEntryId = snapshot.session.tipEntryId;
    // All later work uses this snapshot, even if a caller does not hold a narrative run lock.
    await Promise.resolve();
    assertRunning(input.signal);
    const resolved = dependencies.modelClient.resolve(snapshot.modelConfig.providerId, snapshot.modelConfig.modelId);
    const model = snapshot.modelLimits ? { ...resolved, ...snapshot.modelLimits } : resolved;
    const materials = selectContextMaterials({ ...snapshot, userCharacterId: snapshot.session.userCharacterId });
    const rendered = await renderContext(snapshot, materials, input.signal);
    const inputMessage = rendered.input;
    if (dependencies.afterRender) {
      const hookNodes = new Map<string, RenderedNode>();
      for (const [id, node] of rendered.nodes) {
        hookNodes.set(id, node);
        if (id === 'context' && inputMessage) {
          hookNodes.set('userInput', { id: 'userInput', name: '用户输入', kind: 'system',
            enabled: true, role: 'user', messages: [inputMessage] });
        }
      }
      await dependencies.afterRender(hookNodes, snapshot.inputEntryId
        ? { messageId: snapshot.inputEntryId, text: snapshot.inputText } : null);
      for (const node of rendered.nodes.values()) {
        node.messages = node.messages.filter(row => row.message.content.length > 0);
      }
    }
    assertRunning(input.signal);
    const writableRunRoots = snapshot.inputEntryId && inputMessage?.message.content.trim()
      ? snapshot.state.records.run.filter(row => Object.hasOwn(row, 'value')).map(row => row.id) : [];
    if (inputMessage && writableRunRoots.length) inputMessage.message.content += '\n\n' + MODEL_STATE_PROMPT;
    const result = await compactHistory(snapshot, rendered, materials, model, async request => {
      dependencies.modelClient.assertMessageOrder(model, request.messages);
      return dependencies.summarize({
        ...request, model, credentialRef: snapshot.modelConfig.credentialRef, signal: input.signal,
        modelParameters: snapshot.preset.config.modelParameters,
        onStarted: () => notify({ type: 'summary_started' }),
      });
    }, input.signal);
    assertRunning(input.signal);
    let compiled: ReturnType<typeof assembleContext> | undefined;
    let rejected = result.failure ? failure(result.failure) : undefined;
    if (!rejected) {
      try {
        compiled = assembleContext(snapshot, rendered, model);
        if (compiled.estimatedInputTokens >= compiled.inputBudget) throw new AppError('CONTEXT_BUDGET_EXCEEDED');
        dependencies.modelClient.assertMessageOrder(model, compiled.messages);
      } catch (error) { rejected = failure(error); }
    }
    const { runId, assistantEntryId, session } = snapshot;
    if (session.tipEntryId && runId && assistantEntryId && (result.summaryDraft || !rejected)) {
      const draft = result.summaryDraft && { ...result.summaryDraft, id: randomUUID(), runId, parentId: session.tipEntryId };
      const checkpoint = !rejected
        ? { firstRunId: result.firstRunId, summaryEntryId: draft?.id ?? result.summaryEntryId } : null;
      try {
        if (draft && !input.writePermit && sourceHash(dependencies.sessions.getContextHistory(session.id, session.tipEntryId).entries)
          !== sourceHash(snapshot.historyEntries)) throw new AppError('TIP_CONFLICT');
        const entry = dependencies.sessions.publishContext(session.id, runId, assistantEntryId, session.tipEntryId,
          checkpoint, draft, input.writePermit);
        if (entry && draft) {
          receipt.parentEntryId = entry.id;
          receipt.summary = { entryId: entry.id, metrics: draft.metrics };
          notify({ type: 'summary_saved', entryId: entry.id });
        }
      } catch (error) {
        if (error instanceof AppError && (error.code === 'TIP_CONFLICT' || error.code === 'SESSION_NOT_FOUND')) throw error;
        throw new AppError('MESSAGE_PERSIST_FAILED');
      }
    }
    assertRunning(input.signal);
    if (!compiled || rejected) return { ...receipt, ok: false, failure: rejected ?? { code: 'INTERNAL_ERROR' } };
    const { diagnostics, activation, ...request } = compiled;
    return { ...receipt, ok: true, writableRunRoots, loadedMaterials: result.loadedMaterials ?? [], activation, diagnostics: {
      ...diagnostics, compaction: {
        strategy: snapshot.preset.config.contextStrategy.strategy, initialInputTokens: result.initialInputTokens,
        fixedInputTokens: result.fixedInputTokens, removedRuns: result.removedRuns, firstRunId: result.firstRunId,
        previousSummaryEntryId: snapshot.summaryEntryId, adoptedSummaryEntryId: receipt.summary?.entryId ?? result.summaryEntryId,
      },
    }, request: {
      ...request, model, credentialRef: snapshot.modelConfig.credentialRef,
    } };
  } catch (error) {
    return { ...receipt, ok: false, failure: failure(error) };
  }
}
