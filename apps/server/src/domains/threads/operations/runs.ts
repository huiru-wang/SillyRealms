import { randomUUID } from 'node:crypto';
import type { Agent } from '@earendil-works/pi-agent-core';
import type { RunRequest, CompleteRequest } from '@sillyrealms/sdk/agent-contract';
import {
  execute,
  complete,
  emptyUsage,
  effectiveAgentOptions,
  TurnLog,
  type AgentCatalog,
  type ExecutionStats,
} from '../../agent/index.js';
import type { EventHub } from '../../../infrastructure/events/event-hub.js';
import type { RunWritePermit } from '../../../infrastructure/cache/index.js';
import type { AppEvent } from '../../../shared/events.js';
import type { ResolveStageCaller, StageBinding } from '../../../shared/stage-binding.js';
import { AppError } from '../../../platform/errors.js';
import { requireNarrativeModelId } from '../../../shared/narrative-model.js';
import { cancellationReason, failureReason, type NarrativeStopReason } from '../../../shared/turn-outcome.js';
import type { PreparedContext, buildMessages } from '../../context/index.js';
import type { SessionService } from '../../sessions/index.js';
import type { PluginService } from '../../plugins/index.js';
import type { ThreadService } from '../service.js';
import type { ThreadRef } from '../types.js';
import { recordRun, type PublishProgress } from './record-run.js';

export type TurnRequest = {
  session: ReturnType<SessionService['configuration']> | null;
  threadId?: string;
  throughEntryId?: string | null;
  definition: ReturnType<AgentCatalog['require']>;
  input: string;
  pluginId?: string;
  runId?: string;
  signal: AbortSignal;
};

type Dependencies = {
  context: {
    prepareTurn(
      request: TurnRequest,
    ): Promise<{ prepared: PreparedContext; binding: ReturnType<AgentCatalog['prepareTools']> }>;
    buildMessages: typeof buildMessages;
  };
  createAgent: (modelConfigId: string) => Agent;
  threads: ThreadService;
  sessions: SessionService;
  agents: Pick<AgentCatalog, 'require'>;
  events: EventHub;
  resolveStageCaller: ResolveStageCaller;
  plugins: Pick<PluginService, 'requireStagePlugin'>;
};
type RequestContext = { sessionId?: string; timeoutMs?: number; binding?: StageBinding };
export type Invocation = RunRequest & RequestContext;
type DirectRequest = CompleteRequest & RequestContext;
export type Observer = (name: string, data: unknown) => void;
type Recording = { permit: RunWritePermit; receipt: ReturnType<ThreadService['createRun']> };

function aborted(signal: AbortSignal) {
  return new AppError(
    signal.reason?.name === 'TimeoutError'
      ? 'AGENT_TIMEOUT'
      : signal.reason === 'server_shutdown'
        ? 'SERVER_SHUTTING_DOWN'
        : 'RUN_STOPPED',
  );
}

export function createRuntime({
  context,
  createAgent,
  sessions,
  agents,
  threads,
  events,
  plugins,
  resolveStageCaller,
}: Dependencies) {
  const active = new Map<string, { target: ThreadRef; controller: AbortController; completion: Promise<void> }>();
  const shutdownController = new AbortController();
  const pending = new Set<Promise<unknown>>();
  function track<T>(task: Promise<T>) {
    pending.add(task);
    return task.finally(() => pending.delete(task));
  }

  function caller(sessionId: string | undefined, binding: StageBinding) {
    const worldId = sessionId
      ? sessions.configuration(sessionId).worldId
      : binding.kind === 'world'
        ? binding.worldId
        : '';
    return resolveStageCaller(binding, worldId);
  }

  function invocationSignal({ timeoutMs }: RequestContext, external?: AbortSignal, local?: AbortSignal) {
    const signals = [shutdownController.signal];
    if (external) signals.push(external);
    if (local) signals.push(local);
    if (timeoutMs) signals.push(AbortSignal.timeout(timeoutMs));
    return AbortSignal.any(signals);
  }

  type SessionConfig = ReturnType<SessionService['configuration']>;
  function modelFor(request: Invocation | DirectRequest, session: SessionConfig | null) {
    const modelConfigId =
      request.modelConfigId ?? requireNarrativeModelId(session?.runtimeConfig.apiModelConfigId ?? null);
    const options = { ...request.options };
    if (
      modelConfigId === session?.runtimeConfig.apiModelConfigId &&
      !options.thinkingLevel &&
      session.runtimeConfig.thinkingLevel
    )
      options.thinkingLevel = session.runtimeConfig.thinkingLevel;
    return { agent: createAgent(modelConfigId), options, modelConfigId };
  }

  async function prepare(
    request: Invocation,
    session: SessionConfig | null,
    signal: AbortSignal,
    target?: ThreadRef,
    runId?: string,
  ) {
    if (!request.input.trim() || request.input.length > 100000) throw new AppError('INVALID_REQUEST');
    if (request.binding) caller(session?.id, request.binding);
    const pluginId = request.binding?.kind === 'plugin' ? request.binding.packageId : undefined;
    const agentId = request.agentId ?? (runId ? session?.runtimeConfig.agentId : undefined);
    if (!agentId) throw new AppError('INVALID_REQUEST');
    const definition = agents.require(agentId, pluginId ? plugins.requireStagePlugin(pluginId).agents : undefined);
    const { agent, options, modelConfigId } = modelFor(request, session);
    const model = agent.state.model;
    effectiveAgentOptions(model, {
      ...options,
      maxOutputTokens: Math.min(
        definition.context.maxOutputTokens,
        options.maxOutputTokens ?? model.maxTokens,
        model.maxTokens,
      ),
    });
    const throughEntryId = target ? threads.tip(target) : null;
    const { binding, prepared } = await context.prepareTurn({
      definition,
      input: request.input,
      session,
      threadId: target?.threadId,
      throughEntryId,
      pluginId,
      signal,
      runId,
    });
    if (signal.aborted) throw aborted(signal);
    if (request.binding) caller(session?.id, request.binding);
    const { tools, displays } = binding.bind();
    agent.state.tools = tools;
    return { agent, options, modelConfigId, prepared, displays, definition, throughEntryId };
  }

  async function infer(
    state: Awaited<ReturnType<typeof prepare>>,
    signal: AbortSignal,
    stats: ExecutionStats,
    publish: PublishProgress,
    record?: Recording,
  ) {
    const { agent, prepared, modelConfigId, options } = state;
    const built = await context.buildMessages(prepared, {
      agent,
      signal,
      stats,
      options,
      userEntryId: record?.receipt.userEntryId,
      materialIds: record?.receipt.materialIds,
      onSummary: () => publish('run.summarizing', {}),
      onCut(summary) {
        signal.throwIfAborted();
        if (record) {
          const { permit } = record;
          threads.saveCompaction(permit, { ...summary, parentId: threads.tip(permit)! }, stats.usage);
        }
        publish('run.summarized', { entryId: summary.id });
      },
    });
    if (record)
      stats.progress = (usage, adopt) => threads.progress(record.permit, usage, adopt ? built.checkpoint() : undefined);
    const recorder = recordRun(threads, record?.permit, built.entries, publish, signal, state.displays);
    return execute({ ...built, agent, signal, stats, options, modelConfigId, recorder });
  }

  async function temporary(request: Invocation | DirectRequest, external?: AbortSignal, observe?: Observer) {
    const signal = invocationSignal(request, external);
    const stats: ExecutionStats = { usage: emptyUsage() };
    let model: Agent['state']['model'] | undefined;
    const publish: Observer = (name, data) =>
      observe?.(name, {
        ...('threadId' in request ? { threadId: request.threadId } : {}),
        provider: model?.provider ?? null,
        model: model?.id ?? null,
        timestamp: Date.now(),
        ...(data as object),
      });
    try {
      signal.throwIfAborted();
      const session = request.sessionId ? sessions.configuration(request.sessionId) : null;
      if ('messages' in request) {
        const resolved = modelFor(request, session);
        model = resolved.agent.state.model;
        let offset = 0,
          reasoningOffset = 0;
        const messageId = randomUUID();
        return await complete({
          ...resolved,
          signal,
          stats,
          messages: request.messages,
          onDelta: (text, kind) => {
            const delta = kind === 'text' ? { content: text } : { content: '', reasoning_content: text };
            publish('run.delta', {
              messageId,
              offset,
              reasoningOffset,
              status: 'streaming',
              messages: [{ role: 'assistant', delta }],
            });
            if (kind === 'text') offset += text.length;
            else reasoningOffset += text.length;
          },
        });
      }
      if (!request.agentId || (request.threadId !== undefined && !session)) throw new AppError('INVALID_REQUEST');
      const target =
        session && request.threadId !== undefined ? { sessionId: session.id, threadId: request.threadId } : undefined;
      const state = await prepare(request, session, signal, target);
      model = state.agent.state.model;
      const log = TurnLog.open(randomUUID(), request.sessionId ?? 'temporary', state.definition.id, model);
      const work = () => infer(state, signal, stats, publish);
      try {
        return await (log ? log.run(work) : work());
      } finally {
        log?.finish();
      }
    } catch (error) {
      throw Object.assign(
        signal.aborted ? aborted(signal) : error instanceof AppError ? error : new AppError('PROVIDER_ERROR'),
        { usage: stats.usage },
      );
    } finally {
      publish('run.usage', { usage: stats.usage });
    }
  }

  async function start(request: Invocation, target: ThreadRef, observe?: Observer, external?: AbortSignal) {
    const controller = new AbortController();
    const signal = invocationSignal(request, external, controller.signal);
    if (signal.aborted) throw aborted(signal);
    const session = sessions.configuration(target.sessionId);
    const runId = randomUUID();
    const permit = threads.acquireRun({ ...target, worldId: session.worldId, runId });
    let state: Awaited<ReturnType<typeof prepare>>;
    let receipt: ReturnType<ThreadService['createRun']>;
    try {
      state = await prepare(request, session, signal, target, runId);
      if (signal.aborted) throw aborted(signal);
      receipt = threads.createRun(
        permit,
        request.input,
        state.definition.id,
        state.prepared.loadedMaterials,
        state.throughEntryId,
      );
    } catch (error) {
      threads.releaseRun(permit);
      throw signal.aborted ? aborted(signal) : error;
    }

    const model = state.agent.state.model;
    const log = TurnLog.open(runId, session.id, state.definition.id, model);
    const fields = () => ({ ...target, runId, provider: model.provider, model: model.id, timestamp: Date.now() });
    const emit = (event: AppEvent) => {
      log?.event(event);
      events.publish(session.id, event);
      if (event.event !== 'run.created') observe?.(event.event, event.data);
    };
    const publish: PublishProgress = (event, data) => emit({ event, data: { ...fields(), ...data } } as AppEvent);
    const stats: ExecutionStats = { usage: emptyUsage(), progress: (usage) => threads.progress(permit, usage) };
    const work = async () => {
      const result = await infer(state, signal, stats, publish, { permit, receipt });
      return result.finishReason === 'length' ? ('output_limit_reached' as const) : null;
    };
    const settle = (reason: NarrativeStopReason | null) => {
      let settled: ReturnType<ThreadService['settleRun']>;
      try {
        settled = threads.settleRun(permit, signal.aborted ? cancellationReason(signal) : reason, stats, () =>
          sessions.touch(session.id),
        );
      } catch (error) {
        const code = error instanceof AppError ? error.code : 'STORAGE_UNAVAILABLE';
        log?.settlementError(code);
        observe?.('storage.error', { code });
        return;
      } finally {
        active.delete(runId);
        threads.releaseRun(permit);
      }
      const common = fields();
      for (const tool of settled.interrupted) emit({ event: 'run.tool', data: { ...common, tool } });
      emit({ event: 'run.usage', data: { ...common, usage: settled.usage } });
      const data = { ...common, savedMessageIds: settled.savedMessageIds, tipEntryId: settled.tipEntryId };
      if (settled.stopReason) emit({ event: 'run.stopped', data: { ...data, stop_reason: settled.stopReason } });
      else emit({ event: 'run.completed', data });
    };
    // Queue model work behind the committed receipt, including synchronous provider errors.
    const completion = Promise.resolve()
      .then(() => (log ? log.run(work) : work()))
      .then(settle, (error) => settle(failureReason(error, !!stats.started)));
    active.set(runId, { target, controller, completion });
    const accepted = {
      runId,
      userEntryId: receipt.userEntryId,
      userMessage: receipt.userMessage,
      tipEntryId: receipt.tipEntryId,
      ...target,
    };
    observe?.('accepted', accepted);
    emit({
      event: 'run.created',
      data: {
        ...fields(),
        messages: [{ ...receipt.userMessage, role: 'user', status: 'complete' }],
        tipEntryId: receipt.tipEntryId,
      },
    });
    return accepted;
  }

  function stop(target: ThreadRef, runId: string) {
    const run = active.get(runId);
    if (!run || run.target.sessionId !== target.sessionId || run.target.threadId !== target.threadId)
      throw new AppError('RUN_NOT_FOUND');
    if (!run.controller.signal.aborted) {
      threads.markStopping(target, runId);
      run.controller.abort('cancelled');
    }
    return { runId, stopping: true };
  }
  async function shutdown() {
    shutdownController.abort('server_shutdown');
    await Promise.allSettled([...pending, ...[...active.values()].map((run) => run.completion)]);
  }
  return {
    execute: (request: Invocation, signal?: AbortSignal, observe?: Observer) =>
      track(temporary(request, signal, observe)),
    complete: (request: DirectRequest, signal?: AbortSignal, observe?: Observer) =>
      track(temporary(request, signal, observe)),
    start: (request: Invocation, target: ThreadRef, observe?: Observer, signal?: AbortSignal) =>
      track(start(request, target, observe, signal)),
    stop,
    shutdown,
    caller,
  };
}
export type Runtime = ReturnType<typeof createRuntime>;
