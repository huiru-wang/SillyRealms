import { randomUUID } from 'node:crypto';
import type { Agent } from '@earendil-works/pi-agent-core';
import type { ContextService } from '../context/index.js';
import type { SessionService, NarrativeStopReason } from '../sessions/index.js';
import type { PresetReader } from '../presets/index.js';
import type { RuntimeCache } from '../../infrastructure/cache/index.js';
import type { EventHub } from '../../infrastructure/events/event-hub.js';
import type { AppEvent } from '../../shared/events.js';
import { AppError } from '../../platform/errors.js';
import { requireNarrativeModelId } from '../../shared/narrative-model.js';
import { cancellationReason, failureReason } from '../../shared/turn-outcome.js';
import { executeRun, type RunResult } from './execute-run.js';
import { TurnLog } from './turn-log.js';

export type NarrativeDependencies = {
  context: ContextService; createAgent: (modelConfigId: string) => Agent;
  sessions: SessionService; presets: Pick<PresetReader, 'require'>; cache: RuntimeCache; events: EventHub;
};

export function createRunCommands({ context, createAgent, sessions, presets, cache, events }: NarrativeDependencies) {
  const active = new Map<string, { runId: string; controller: AbortController; completion: Promise<void> }>();
  const admissionController = new AbortController();
  const pendingInputs = new Set<Promise<string>>();
  let closing = false, storageFailed = false;
  async function submit(sessionId: string, text: string) {
    if (closing) throw new AppError('SERVER_SHUTTING_DOWN');
    if (storageFailed) throw new AppError('STORAGE_UNAVAILABLE');
    if (!text.trim() || text.length > 100_000) throw new AppError('INVALID_REQUEST');
    const session = sessions.require(sessionId), runId = randomUUID();
    const preset = presets.require(session.runtimeConfig.narrativePresetId, 'narrative');
    const modelConfigId = requireNarrativeModelId(session.runtimeConfig.apiModelConfigId);
    const permit = cache.acquireRun({ sessionId, runId, worldId: session.worldId });
    let agent: Agent | undefined, modelError: unknown;
    try { agent = createAgent(modelConfigId); } catch (error) { modelError = error; }
    const model = agent?.state.model;
    const config = { modelConfigId, presetId: preset.id, contextStrategy: preset.config.contextStrategy };
    const controller = new AbortController(), signal = controller.signal;
    let receipt: ReturnType<SessionService['createRun']>;
    const rendering = context.renderTemplate(sessionId, text, { signal: admissionController.signal });
    pendingInputs.add(rendering);
    try {
      const rendered = await rendering;
      if (closing) throw new AppError('SERVER_SHUTTING_DOWN');
      if (storageFailed) throw new AppError('STORAGE_UNAVAILABLE');
      receipt = sessions.createRun(permit, rendered);
    } catch (error) {
      cache.releaseRun(permit);
      throw error;
    } finally {
      pendingInputs.delete(rendering);
    }

    const log = TurnLog.open(runId, sessionId, preset.id, model);
    const fields = () => ({ sessionId, runId, provider: model?.provider ?? null, model: model?.id ?? null, timestamp: Date.now() });
    const emit = (event: AppEvent) => {
      log?.event(event);
      events.publish(sessionId, event);
    };
    const result: RunResult = { metrics: { requests: [] } };
    const work = async () => {
      if (!agent) throw modelError;
      return executeRun({ sessions, context, agent, permit, config, signal, result, userEntryId: receipt.userEntryId,
        publish(event, data) { emit({ event, data: { ...fields(), ...data } } as AppEvent); } });
    };
    const settle = (reason: NarrativeStopReason | null) => {
      if (signal.aborted) reason = cancellationReason(signal);
      let settled: ReturnType<SessionService['settleRun']>;
      try {
        settled = sessions.settleRun(permit, reason, result.metrics.requests.length || result.metrics.budgetFailure ? result.metrics : null, result.activation);
      } catch (error) {
        storageFailed = true;
        const code = error instanceof AppError ? error.code : 'STORAGE_UNAVAILABLE';
        if (log) log.settlementError(code);
        else console.error('Failed to settle narrative run', { sessionId, runId, phase: 'settlement', code });
        return;
      } finally { active.delete(sessionId); cache.releaseRun(permit); }
      reason = settled.stopReason;
      if (!log) console.info('Narrative run settled', { sessionId, runId, phase: reason ? 'stopped' : 'completed',
        stopReason: reason, requests: settled.usage.recordedRequestCount });
      const common = fields();
      for (const tool of settled.interrupted) emit({ event: 'run.tool', data: { ...common, tool } });
      if (settled.activationSaved) emit({ event: 'session.context_activation.updated', data: { sessionId, runId } });
      emit({ event: 'run.usage', data: { ...common, usage: settled.usage } });
      const data = { ...common, savedMessageIds: settled.savedMessageIds, tipEntryId: settled.tipEntryId };
      if (reason) emit({ event: 'run.stopped', data: { ...data, stop_reason: reason } });
      else {
        emit({ event: 'run.completed', data });
        if (settled.tipEntryId) events.publish(sessionId, { event: 'run.state_update.requested',
          data: { sessionId, runId, tipEntryId: settled.tipEntryId } });
      }
    };
    // Capture facts and preset nodes synchronously, before a run.created listener can edit defaults.
    const execution = log ? log.run(work) : work();
    const completion = execution.then(settle, error => settle(failureReason(error, result.metrics.requests.length > 0)));
    active.set(sessionId, { runId, controller, completion });
    emit({ event: 'run.created', data: { ...fields(), messages: [{ ...receipt.userMessage, role: 'user', status: 'complete' }], tipEntryId: receipt.tipEntryId } });
    return receipt;
  }
  function stop(sessionId: string, runId: string) {
    const run = active.get(sessionId);
    if (!run || run.runId !== runId) throw new AppError('RUN_NOT_FOUND');
    if (!run.controller.signal.aborted) {
      sessions.markStopping(sessionId, runId);
      run.controller.abort('cancelled');
    }
    return { runId, stopping: true };
  }
  async function shutdown() {
    closing = true;
    admissionController.abort('server_shutdown');
    for (const run of active.values()) run.controller.abort('server_shutdown');
    await Promise.allSettled(pendingInputs);
    await Promise.all([...active.values()].map(run => run.completion));
  }
  return { submit, stop, shutdown };
}
