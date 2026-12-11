import type { RunOptions, Session } from '../sessions/index.js';
import { randomUUID } from 'node:crypto';
import { createRunLogger } from '../../infrastructure/logging/run-logger.js';
import type { RunWritePermit } from '../../infrastructure/cache/index.js';
import { z } from 'zod';
import { AppError } from '../../platform/errors.js';
import type { ModelInfo } from '../../infrastructure/model/client.js';
import { requireNarrativeModelId } from '../../shared/narrative-model.js';
import { createModelExecutor } from './model-call.js';
import { startNarrative } from './start.js';
import { prepareRegeneration } from './regenerate.js';
import type { AcceptedNarrative, ActiveNarrative, NarrativeDependencies, SubmitInput, ReadyNarrative } from './types.js';

export type { AcceptedNarrative, NarrativeDependencies, SubmitInput } from './types.js';
const identifier = z.string().min(1).refine(value => value === value.trim());
const submitSchema = z.object({
  sessionId: identifier,
  input: z.object({ text: z.string().refine(value => value.trim().length > 0, '输入不能为空') }).strict(),
  expectedTipEntryId: identifier.nullable(),
}).strict();

/** One lock spans admission, all generation stages and settlement. */
export function createNarrativeUsecases(dependencies: NarrativeDependencies) {
  const executeModel = createModelExecutor(dependencies.modelClient);
  const active = new Map<string, ActiveNarrative>();
  let shuttingDown = false;
  let storageFailed = false;
  let closing: Promise<void> | undefined;
  const check = (sessionId: string) => {
    if (storageFailed) throw new AppError('STORAGE_UNAVAILABLE');
    if (shuttingDown) throw new AppError('SERVER_SHUTTING_DOWN');
    const session = dependencies.sessions.require(sessionId);
    if (active.has(sessionId)) throw new AppError('RUN_ALREADY_ACTIVE');
    return session;
  };
  const begin = (session: Session, runId: string,
    prepare: (permit: RunWritePermit, assistantEntryId: string) => ReadyNarrative): AcceptedNarrative => {
    const assistantEntryId = randomUUID(), sessionId = session.id;
    const agent = dependencies.agentForSession?.(sessionId);
    const permit = dependencies.cache.acquireRun({ sessionId, worldId: session.worldId, runId });
    const run: ActiveNarrative = { runId, assistantEntryId, bodyExecutor: agent ? 'pi-agent' : 'model',
      executeBody: agent ?? executeModel, controller: new AbortController(),
      completion: Promise.resolve(), log: createRunLogger({ runId, sessionId }, dependencies.logSink) };
    active.set(sessionId, run);
    const release = () => {
      if (active.get(sessionId) === run) active.delete(sessionId);
      dependencies.cache.releaseRun(permit);
    };
    try {
      const config = session.runtimeConfig;
      const preset = dependencies.presets.require(config.narrativePresetId, 'narrative');
      const modelId = requireNarrativeModelId(config.apiModelConfigId ?? preset.apiModelConfigId);
      let resolved: ModelInfo | undefined, resolutionError: unknown;
      try {
        const binding = dependencies.models.require(modelId, 'text-generation');
        resolved = dependencies.modelClient.resolve(binding.providerId, binding.modelId);
      } catch (error) {
        // Admission remains user-first even when model preparation cannot succeed.
        resolutionError = error;
      }
      const ready = dependencies.transaction(() => {
        const receipt = prepare(permit, assistantEntryId);
        dependencies.sessions.setContextConfig(permit, assistantEntryId, {
          presetId: preset.id, modelConfigId: modelId, contextStrategy: preset.config.contextStrategy,
          contextWindow: resolved?.contextWindow ?? null, modelMaxTokens: resolved?.maxTokens ?? null,
        });
        return receipt;
      });
      startNarrative({ ...dependencies, onStorageFailure(error) {
        storageFailed = true;
        dependencies.onStorageFailure?.(error);
      } }, sessionId, modelId, run, ready, permit, release, () => {
        if (!resolved) throw resolutionError;
        return resolved;
      });
      return { runId, assistantEntryId, userEntryId: ready.userMessage.id, userMessage: { ...ready.userMessage },
        tipEntryId: ready.tipEntryId, deletedMessageIds: [...ready.deletedMessageIds] };
    } catch (error) { release(); throw error; }
  };
  const submit = (input: SubmitInput): AcceptedNarrative => {
    const value = submitSchema.parse(input), { sessionId, expectedTipEntryId } = value;
    const session = check(sessionId), runId = randomUUID();
    if (session.tipEntryId !== expectedTipEntryId) throw new AppError('TIP_CONFLICT');
    return begin(session, runId, (permit, assistantId) => {
      const timestamp = Date.now();
      const user = dependencies.sessions.beginRun(sessionId, runId, assistantId, {
        id: randomUUID(), parentId: expectedTipEntryId, timestamp,
        payload: { message: { role: 'user', content: value.input.text, timestamp } },
      }, permit);
      return { userMessage: { id: user.id, status: 'complete', role: 'user', content: value.input.text, timestamp: user.timestamp },
        tipEntryId: user.id, deletedMessageIds: [], notifications: [] };
    });
  };
  const regenerate = (sessionId: string): AcceptedNarrative => {
    const session = check(identifier.parse(sessionId));
    const runId = dependencies.sessions.latestGenerationRunId(sessionId);
    return begin(session, runId, (permit, assistantEntryId) => prepareRegeneration(dependencies, permit, assistantEntryId));
  };

  const stop = (sessionId: string, runId: string, assistantEntryId: string): { runId: string; assistantEntryId: string; stopping: true } => {
    dependencies.sessions.require(identifier.parse(sessionId));
    const run = active.get(sessionId);
    if (!run || run.runId !== identifier.parse(runId) || run.assistantEntryId !== identifier.parse(assistantEntryId)) throw new AppError('RUN_NOT_FOUND');
    if (shuttingDown && run.controller.signal.reason === 'server_shutdown') throw new AppError('SERVER_SHUTTING_DOWN');
    if (!run.controller.signal.aborted) {
      dependencies.sessions.markStopping(sessionId, runId, assistantEntryId);
      run.log('run.stop_requested', { reason: 'cancelled' });
      run.controller.abort('cancelled');
    }
    return { runId, assistantEntryId, stopping: true };
  };

  const shutdown = (): Promise<void> => {
    if (closing) return closing;
    shuttingDown = true;
    for (const run of active.values()) {
      if (!run.controller.signal.aborted) {
        run.log('run.stop_requested', { reason: 'server_shutdown' });
        run.controller.abort('server_shutdown');
      }
    }
    closing = Promise.all([...active.values()].map(run => run.completion)).then(() => undefined);
    return closing;
  };

  const list = (sessionId: string, options: RunOptions = {}) => dependencies.sessions.listRuns(sessionId, options);
  const get = (sessionId: string, runId: string) => dependencies.sessions.getRun(sessionId, runId);
  const usage = (sessionId: string) => dependencies.sessions.recordedUsage(sessionId);

  return { submit, regenerate, stop, shutdown, list, get, usage };
}

export type NarrativeUsecases = ReturnType<typeof createNarrativeUsecases>;
