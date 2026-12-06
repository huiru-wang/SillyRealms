import { MODEL_STATE_TAG, type StateService } from '../../modules/state/service.js';
import { AppError } from '../../errors.js';
import type { ModelFinishReason, ModelSnapshot } from '../../infrastructure/model/client.js';
import type { ContextActivation, RequestMetrics } from '../../modules/sessions/service.js';
import type { NarrativeEvent, NarrativeSettlement, NarrativeStopReason, RunEventFields } from './events.js';
import type { NarrativeDependencies, NarrativeExecution } from './types.js';
import { assertRunning, callModel, cancellationReason, copySnapshot, failureReason, hasPublicOutput } from './model-call.js';

/** User-first execution, optional single summary, then narrative and one settlement. */
export async function executeNarrative(dependencies: NarrativeDependencies, execution: NarrativeExecution): Promise<NarrativeSettlement | null> {
  const { sessions, modelClient, events } = dependencies;
  const { sessionId, runId, userEntryId, assistantEntryId, userMessage, tipEntryId: acceptedTipEntryId, deletedMessageIds, provider, model, prepared, getApiKey, signal, log, writePermit } = execution;
  let snapshot: ModelSnapshot = { role: 'assistant', content: '', reasoning_content: '', tool_calls: [] };
  let drafts: Awaited<ReturnType<NonNullable<NarrativeExecution['plugins']>['afterGenerate']>> = [];
  let writableRunRoots: readonly string[] = [];
  let stateBlocks: string[] | undefined;
  let activation: ContextActivation | undefined;
  let attempted = false, receivedTerminal = false, publishedDelta = false;
  let metrics: RequestMetrics | null = null;
  let finishReason: ModelFinishReason | undefined, stopReason: NarrativeStopReason | undefined;
  let parentId = acceptedTipEntryId ?? userEntryId;
  const fields = (): RunEventFields => ({ runId, assistantEntryId, sessionId, provider, model, timestamp: Date.now() });
  const publish = (event: NarrativeEvent) => {
    try { events.publish(sessionId, event); } catch { /* Delivery is independent of storage. */ }
  };
  publish({ event: 'run.created', data: { ...fields(), messages: [{ ...userMessage }], tipEntryId: acceptedTipEntryId, deletedMessageIds } });
  try {
    assertRunning(signal);
    const context = await prepared;
    if (context.ok) activation = context.activation;
    if (context.ok) log('context.completed', { ...context.diagnostics, parentEntryId: context.parentEntryId,
      summaryEntryId: context.summary?.entryId ?? null });
    else log('context.failed', { failure: context.failure, parentEntryId: context.parentEntryId,
      summaryEntryId: context.summary?.entryId ?? null });
    if (context.parentEntryId !== null) parentId = context.parentEntryId;
    assertRunning(signal);
    if (!context.ok) {
      stopReason = context.failure.code === 'SUMMARY_FAILED'
        ? 'summary_failed' : failureReason(new AppError(context.failure.code), false);
    }
    if (context.ok) {
      const compiled = context.request, selected = compiled.model;
      const apiKey = await getApiKey(compiled.credentialRef);
      assertRunning(signal);
      writableRunRoots = context.writableRunRoots;
      const outputTags = new Set(execution.plugins?.outputTags);
      if (writableRunRoots.length) outputTags.add(MODEL_STATE_TAG);
      const result = await callModel(modelClient, selected, compiled.messages, {
        apiKey, signal, maxTokens: compiled.maxTokens,
        ...compiled.modelParameters,
        onDiagnostic(event) {
          log('model.' + event.type, { purpose: 'narrative', provider: selected.providerId,
            model: selected.modelId, source: event.source, raw: event.data });
        },
      }, { events, fields: fields(), messageId: assistantEntryId, outputTags });
      ({ snapshot, attempted, metrics, finishReason, stopReason, receivedTerminal, publishedDelta } = result);
      if (!stopReason && writableRunRoots.length && snapshot.content.trim()) {
        stateBlocks = result.matches.filter(hit => hit.tag === MODEL_STATE_TAG).map(hit => hit.payload);
      }
      if (!stopReason && execution.plugins) drafts = await execution.plugins.afterGenerate(result.raw,result.matches);
      if (!stopReason && !hasPublicOutput(snapshot) && !drafts.length && writableRunRoots.length &&
          result.matches.some(hit => hit.tag === MODEL_STATE_TAG)) stopReason = 'model_output_invalid';
      if (metrics && metrics.requests.length) {
        metrics = { ...metrics, context: { ...compiled.context, requestId: metrics.requests.at(-1)!.requestId } };
      }
    }
  } catch (error) {
    stopReason = signal.aborted ? cancellationReason(signal) : failureReason(error, attempted);
  }

  if (signal.aborted) stopReason = cancellationReason(signal);
  if (receivedTerminal || publishedDelta || hasPublicOutput(snapshot)) {
    publish({ event: 'run.delta', data: {
      ...fields(), messageId: assistantEntryId, messages: [{
        role: 'assistant', delta: {}, snapshot: copySnapshot(snapshot),
        ...(finishReason === undefined ? {} : { finish_reason: finishReason }),
      }],
    } });
  }
  // A final-snapshot observer can still cancel before persistence begins.
  if (signal.aborted) stopReason = cancellationReason(signal);

  drafts = drafts.filter(d=>!d.generation.aborted);
  let saved;
  let committedState: ReturnType<StateService['prepareModelUpdates']> | undefined;
  try {
    const committed = dependencies.transaction(() => {
      if (sessions.require(sessionId).tipEntryId !== parentId) throw new AppError('TIP_CONFLICT');
      const timestamp = Date.now();
      if (!stopReason && drafts.length) dependencies.plugins?.save(runId,drafts);
      const reply = hasPublicOutput(snapshot) || (!stopReason && drafts.length) ? {
        id: assistantEntryId, parentId, timestamp, payload: { message: { ...copySnapshot(snapshot), timestamp } },
      } : null;
      const stateUpdate = !stopReason && stateBlocks?.length ? dependencies.state.prepareModelUpdates(
        dependencies.state.requireRun(sessionId, runId), dependencies.worlds.require(writePermit.worldId).stateDefinition,
        writableRunRoots, stateBlocks,
      ) : undefined;
      const settlement = sessions.settleRun(sessionId, runId, assistantEntryId, stopReason ?? null, reply,
        metrics, writePermit, activation, stateUpdate?.nextState);
      return { settlement, stateUpdate };
    });
    saved = committed.settlement;
    committedState = committed.stateUpdate;
  } catch (error) {
    if (error instanceof AppError && (error.code === 'RUN_NOT_FOUND' || error.code === 'SESSION_NOT_FOUND' || error.code === 'SESSION_WRITE_LOCKED')) {
      log('run.discarded', { stop_reason: error.code === 'SESSION_NOT_FOUND' ? 'session_deleted' : 'tip_conflict' });
      return null;
    }
    stopReason = error instanceof AppError && error.code === 'TIP_CONFLICT' ? 'tip_conflict' : 'message_persist_failed';
    log('message.persist_failed', { messageId: assistantEntryId, persisted: false, stop_reason: stopReason });
    const invalidMetrics = error instanceof AppError &&
      (error.code === 'INVALID_REQUEST_METRICS' || error.code === 'DUPLICATE_REQUEST_METRICS');
    saved = sessions.settleRun(sessionId, runId, assistantEntryId, stopReason, null, invalidMetrics ? null : metrics, writePermit);
  }
  const notifications: NarrativeSettlement['notifications'] = [];
  if (committedState) {
    log('state_update.result', committedState.diagnostics);
    if (committedState.change) notifications.push(committedState.change);
  }
  if (!saved.stopReason && stateBlocks?.length === 0) log('state_update.result', { status: 'no_updates', accepted: 0, issues: [] });
  if (!saved.stopReason) for (const {pluginId} of drafts)
    notifications.push({event:'plugin.runData.committed',data:{sessionId,runId,assistantEntryId,pluginId}});
  if (saved.activationSaved) notifications.push({ event: 'session.context_activation.updated', data: { sessionId, runId, assistantEntryId } });
  const usageEvent: NarrativeSettlement['usage'] = { event: 'run.usage', data: { ...fields(), usage: saved.usage } };
  const data = { ...fields(), savedMessageIds: saved.savedMessageIds, tipEntryId: saved.tipEntryId };
  return {
    notifications,
    usage: usageEvent,
    terminal: saved.stopReason === null
      ? { event: 'run.completed', data }
      : { event: 'run.stopped', data: { ...data, stop_reason: saved.stopReason } },
  };
}
