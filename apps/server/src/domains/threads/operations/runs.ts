import { randomUUID } from 'node:crypto';
import type { Agent, AgentMessage } from '@earendil-works/pi-agent-core';
import type { AgentRequest } from '@sillyrealms/sdk/agent-contract';
import type { AgentRegistry } from '../../../module/agent/definitions.js';
import { execute } from '../../../module/agent/execute.js';
import { emptyUsage, type ExecutionStats } from '../../../module/agent/usage.js';
import { TurnLog } from '../../../module/agent/turn-log.js';
import type { RuntimeCache, RunWritePermit } from '../../../infrastructure/cache/index.js';
import type { EventHub } from '../../../infrastructure/events/event-hub.js';
import type { AppEvent } from '../../../shared/events.js';
import { AppError } from '../../../platform/errors.js';
import { raceAbort } from '../../../platform/race-abort.js';
import { requireNarrativeModelId } from '../../../shared/narrative-model.js';
import { cancellationReason, failureReason, type NarrativeStopReason } from '../../../shared/turn-outcome.js';
import type { ContextService, RenderedMessage, PreparedSessionMessages } from '../../context/index.js';
import { renderHistory } from '../../context/index.js';
import type { SessionService } from '../../sessions/index.js';
import type { PluginService } from '../../plugins/index.js';
import type { WorldReader } from '../../worlds/index.js';
import { resolveStageCaller, type StageBinding } from '../../capabilities/index.js';
import type { ThreadService } from '../service.js';
import type { Checkpoint } from '../run.js';
import { recordRun, type PublishProgress } from './record-run.js';
import { sessionTranscript } from './messages.js';
import { checkpoint, resolveContext } from './context.js';

type Dependencies = {
  context: ContextService;
  createAgent: (modelConfigId: string) => Agent;
  threads: ThreadService;
  sessions: SessionService;
  agents: AgentRegistry;
  cache: RuntimeCache;
  events: EventHub;
  worlds: WorldReader;
  plugins: Pick<PluginService, 'requireStagePlugin'>;
};
export type Invocation = Omit<AgentRequest, 'agentId'> & {
  agentId?: string;
  sessionId?: string;
  binding?: StageBinding;
  timeoutMs?: number;
};
export type Observer = (name: string, data: unknown) => void;
type Recording = { permit: RunWritePermit; userEntryId: string; publish: PublishProgress };

export function createRuntime({
  context,
  createAgent,
  sessions,
  agents,
  threads,
  cache,
  events,
  worlds,
  plugins,
}: Dependencies) {
  const active = new Map<string, { runId: string; controller: AbortController; completion: Promise<void> }>();
  const shutdownController = new AbortController();
  const pending = new Set<Promise<unknown>>();
  let storageFailed = false;

  function caller(sessionId: string | undefined, binding: StageBinding) {
    const worldId = binding.kind === 'world' ? binding.worldId : '';
    return resolveStageCaller(binding, sessionId ? sessions.require(sessionId).worldId : worldId, plugins);
  }

  function resolve(request: Invocation, threadId?: string) {
    const sessionId = threadId ?? request.sessionId;
    const session = sessionId ? sessions.get(sessionId) : null;
    if ((threadId && !threads.exists(threadId)) || (request.sessionId && !session))
      throw new AppError('SESSION_NOT_FOUND');

    if (request.binding) caller(session?.id, request.binding);
    const pluginId = request.binding?.kind === 'plugin' ? request.binding.packageId : undefined;
    const world = session && worlds.require(session.worldId);
    const id = request.agentId ?? session?.runtimeConfig.agentId;
    if (!id) throw new AppError('INVALID_REQUEST');
    const definition = agents.require(
      id,
      world?.extensions?.agents,
      pluginId ? plugins.requireStagePlugin(pluginId).agents : undefined,
    );
    const modelConfigId =
      request.modelConfigId ?? requireNarrativeModelId(session?.runtimeConfig.apiModelConfigId ?? null);
    const options = { ...request.options };
    if (
      threadId &&
      session?.runtimeConfig.thinkingLevel &&
      !options.thinkingLevel &&
      modelConfigId === session.runtimeConfig.apiModelConfigId
    )
      options.thinkingLevel = session.runtimeConfig.thinkingLevel;
    return { definition, session, pluginId, modelConfigId, options, threadId, request };
  }

  async function infer(
    resolved: ReturnType<typeof resolve>,
    agent: Agent,
    signal: AbortSignal,
    stats: ExecutionStats,
    record?: Recording,
    observe?: Observer,
  ) {
    const { session, threadId, definition, request, pluginId, options, modelConfigId } = resolved;
    const policy = definition.contextStrategy;
    const strategyKey = JSON.stringify([
      policy.strategy,
      policy.maxContextTokens,
      policy.maxOutputTokens,
      options.maxOutputTokens,
      modelConfigId,
      agent.state.model.id,
      agent.state.model.contextWindow,
      definition.id,
      definition.nodes.map((n) => [n.id, n.enabled]),
    ]);
    const inputId = record?.userEntryId ?? randomUUID();
    const sessionTurn = threadId && session && context.usesSessionContext(definition);
    const prepare = async (): Promise<
      | PreparedSessionMessages
      | (Awaited<ReturnType<ContextService['prepareMessages']>> & {
          history?: ReturnType<ThreadService['getContextHistory']>;
        })
    > => {
      if (sessionTurn)
        return context.prepareSessionMessages(session!.id, {
          definition,
          signal,
          input: { entryId: inputId },
          strategyKey,
          pluginId,
        });
      let rows: RenderedMessage[];
      if (threadId) {
        const history = threads.getContextHistory(threadId, inputId, strategyKey);
        rows = renderHistory(history.entries.filter((e) => e.id !== inputId));
        if (history.summary)
          rows.unshift({
            source: 'summary',
            entryId: history.summary.id,
            message: { role: 'system', content: history.summary.payload.summary, timestamp: history.summary.timestamp },
          });
        return {
          ...(await context.prepareMessages(definition, request.input, rows, signal, session?.id, pluginId, 'thread')),
          history,
        };
      }
      rows = resolveContext(threads, request.context);
      return context.prepareMessages(definition, request.input, rows, signal, session?.id, pluginId);
    };
    const prepared = await raceAbort(prepare(), signal);
    signal.throwIfAborted();
    if (request.binding) caller(session?.id, request.binding);
    const permit = record?.permit;
    const { tools, displays } = context.bindTools(definition, prepared, session, pluginId, signal, permit?.runId);
    agent.state.tools = tools;
    const materialIds =
      permit && prepared.loadedMaterials.length ? threads.appendMaterials(permit, prepared.loadedMaterials) : undefined;
    const { messages, entries } = sessionTranscript(prepared, materialIds);
    const templates = new Map<AgentMessage, RenderedMessage>();
    const sources = new Map<AgentMessage, RenderedMessage['source']>();
    const lastBorrowed = !threadId
      ? [...prepared.rows].reverse().find((row) => row.source === 'history' && row.message.role === 'assistant')
      : null;
    for (const [index, message] of messages.entries()) {
      const row = prepared.rows[index]!;
      sources.set(message, row.source);
      if (row.source === 'input') entries.set(message, inputId);
      else if (row.source === 'system') templates.set(message, row);
      else if (row === lastBorrowed) entries.delete(message);
      else if (row.source === 'history' && !entries.has(message)) entries.set(message, randomUUID());
    }
    const publish: PublishProgress = record?.publish ?? ((name, data) => observe?.(name, data));
    const recorder = recordRun(threads, permit, entries, publish, signal, displays);
    const previous = threadId ? threads.latestMain(threadId) : undefined;
    const inherited =
      'snapshot' in prepared ? prepared.snapshot.window : 'history' in prepared ? prepared.history?.window : undefined;
    const window: Checkpoint['window'] = { ...inherited, strategyKey, throughEntryId: inputId };
    let candidate: Checkpoint | undefined;
    if (threadId && record)
      stats.progress = (usage, adopt) => {
        threads.progress(record.permit, usage, adopt ? candidate : undefined);
      };
    return execute({
      agent,
      signal,
      policy,
      modelConfigId,
      options,
      stats,
      recorder,
      previous,
      messages,
      entries,
      sources,
      scopeId: permit?.sessionId,
      userEntryId: inputId,
      fixedNodes: prepared.diagnostics.nodes.filter((n) => n.included && n.kind === 'template'),
      onRequest(current) {
        if (!threadId || !record) return;
        window.throughEntryId = threads.tip(threadId)!;
        candidate = checkpoint(current, entries, templates, { ...window });
      },
      onSummary() {
        publish('run.summarizing', {});
      },
      onCut(boundary, summary) {
        if (!threadId || !record) {
          if (summary) publish('run.summarized', { entryId: summary.id });
          return;
        }
        Object.assign(window, boundary);
        if (!summary) return;
        const parentId = threads.tip(threadId)!;
        threads.saveCompaction(record.permit, { ...boundary, ...summary, parentId });
        window.compactionId = summary.id;
        record.publish('run.summarized', { entryId: summary.id });
      },
    });
  }

  async function temporary(request: Invocation, external?: AbortSignal, observe?: Observer) {
    const signals = [shutdownController.signal];
    if (external) signals.push(external);
    if (request.timeoutMs) signals.push(AbortSignal.timeout(request.timeoutMs));
    const signal = AbortSignal.any(signals);
    let model: Agent['state']['model'] | undefined;
    const publish: Observer = (name, data) =>
      observe?.(name, {
        provider: model?.provider ?? null,
        model: model?.id ?? null,
        timestamp: Date.now(),
        ...(data as object),
      });
    const stats: ExecutionStats = { usage: emptyUsage() };
    try {
      signal.throwIfAborted();
      const resolved = resolve(request);
      const instance = createAgent(resolved.modelConfigId);
      model = instance.state.model;
      const log = TurnLog.open(
        randomUUID(),
        request.sessionId ?? 'temporary',
        resolved.definition.id,
        instance.state.model,
      );
      const work = () => infer(resolved, instance, signal, stats, undefined, publish);
      const execution = raceAbort(log ? log.run(work) : work(), signal);
      pending.add(execution);
      try {
        return await execution;
      } finally {
        pending.delete(execution);
        log?.finish();
      }
    } catch (error) {
      const failure = signal.aborted
        ? new AppError(
            signal.reason?.name === 'TimeoutError'
              ? 'AGENT_TIMEOUT'
              : signal.reason === 'server_shutdown'
                ? 'SERVER_SHUTTING_DOWN'
                : 'RUN_STOPPED',
          )
        : error instanceof AppError
          ? error
          : new AppError('PROVIDER_ERROR');
      throw Object.assign(failure, { usage: stats.usage });
    } finally {
      publish('run.usage', { usage: stats.usage });
    }
  }

  async function start(request: Invocation, threadId?: string, observe?: Observer, external?: AbortSignal) {
    if (shutdownController.signal.aborted) throw new AppError('SERVER_SHUTTING_DOWN');
    if (storageFailed) throw new AppError('STORAGE_UNAVAILABLE');
    if (!request.input.trim() || request.input.length > 100_000 || (threadId && request.context))
      throw new AppError('INVALID_REQUEST');
    const resolved = resolve(request, threadId);
    const { session, definition, modelConfigId } = resolved;
    const runId = randomUUID(),
      scopeId = threadId ?? '@run:' + runId;
    const permit = cache.acquireRun({ sessionId: scopeId, runId, worldId: threadId && session ? session.worldId : '' });
    let agent: Agent | undefined, modelError: unknown;
    try {
      agent = createAgent(modelConfigId);
    } catch (error) {
      modelError = error;
    }
    const model = agent?.state.model;
    const controller = new AbortController();
    const signals = [controller.signal];
    if (external) signals.push(external);
    if (request.timeoutMs) signals.push(AbortSignal.timeout(request.timeoutMs));
    const signal = AbortSignal.any(signals);
    let receipt: ReturnType<ThreadService['createRun']>;
    const rendering =
      threadId && session && context.usesSessionContext(definition)
        ? context.renderTemplate(session.id, request.input, {
            signal: AbortSignal.any([shutdownController.signal, signal]),
          })
        : Promise.resolve(request.input);
    pending.add(rendering);
    try {
      const text = await rendering;
      if (shutdownController.signal.aborted) throw new AppError('SERVER_SHUTTING_DOWN');
      if (storageFailed) throw new AppError('STORAGE_UNAVAILABLE');
      if (request.binding) caller(session?.id, request.binding);
      if (signal.aborted) throw new AppError(signal.reason?.name === 'TimeoutError' ? 'AGENT_TIMEOUT' : 'RUN_STOPPED');
      receipt = threads.createRun(permit, text, definition.id);
    } catch (error) {
      cache.releaseRun(permit);
      throw error;
    } finally {
      pending.delete(rendering);
    }

    const log = TurnLog.open(runId, scopeId, definition.id, model);
    const fields = () => ({
      sessionId: scopeId,
      runId,
      provider: model?.provider ?? null,
      model: model?.id ?? null,
      timestamp: Date.now(),
    });
    const emit = (event: AppEvent) => {
      log?.event(event);
      if (threadId) events.publish(threadId, event);
      if (observe && event.event !== 'run.created') {
        const data: Record<string, unknown> = { ...event.data };
        delete data.sessionId;
        observe(event.event, threadId ? event.data : data);
      }
    };
    const record: Recording = {
      permit,
      userEntryId: receipt.userEntryId,
      publish(event, data) {
        emit({ event, data: { ...fields(), ...data } } as AppEvent);
      },
    };
    const stats: ExecutionStats = { usage: emptyUsage(), progress: (usage) => threads.progress(permit, usage) };
    const work = async () => {
      if (!agent) throw modelError;
      const result = await infer(resolved, agent, signal, stats, record);
      return result.finishReason === 'length' ? ('output_limit_reached' as const) : null;
    };
    const settle = (reason: NarrativeStopReason | null) => {
      if (signal.aborted) reason = cancellationReason(signal);
      let settled: ReturnType<ThreadService['settleRun']>;
      try {
        settled = threads.settleRun(
          permit,
          reason,
          stats,
          threadId && session ? () => sessions.touch(session.id) : undefined,
        );
      } catch (error) {
        storageFailed = true;
        const code = error instanceof AppError ? error.code : 'STORAGE_UNAVAILABLE';
        if (log) log.settlementError(code);
        else console.error('Failed to settle run', { scopeId, runId, phase: 'settlement', code });
        observe?.('storage.error', { code });
        return;
      } finally {
        active.delete(scopeId);
        cache.releaseRun(permit);
      }
      reason = settled.stopReason;
      const common = fields();
      for (const tool of settled.interrupted) emit({ event: 'run.tool', data: { ...common, tool } });
      emit({ event: 'run.usage', data: { ...common, usage: settled.usage } });
      const data = { ...common, savedMessageIds: settled.savedMessageIds, tipEntryId: settled.tipEntryId };
      if (reason) emit({ event: 'run.stopped', data: { ...data, stop_reason: reason } });
      else emit({ event: 'run.completed', data });
    };
    const execution = log ? log.run(work) : work();
    const completion = execution.then(settle, (error) => settle(failureReason(error, !!stats.started)));
    active.set(scopeId, { runId, controller, completion });
    observe?.('accepted', receipt);
    emit({
      event: 'run.created',
      data: {
        ...fields(),
        messages: [{ ...receipt.userMessage, role: 'user', status: 'complete' }],
        tipEntryId: receipt.tipEntryId,
      },
    });
    return receipt;
  }

  function stop(scopeId: string, runId: string) {
    const run = active.get(scopeId);
    if (!run || run.runId !== runId) throw new AppError('RUN_NOT_FOUND');
    if (!run.controller.signal.aborted) {
      threads.markStopping(scopeId, runId);
      run.controller.abort('cancelled');
    }
    return { runId, stopping: true };
  }

  async function shutdown() {
    shutdownController.abort('server_shutdown');
    for (const run of active.values()) run.controller.abort('server_shutdown');
    await Promise.allSettled(pending);
    await Promise.all([...active.values()].map((run) => run.completion));
  }

  return {
    execute: temporary,
    start,
    submit: (threadId: string, input: string) => start({ input }, threadId),
    stop,
    shutdown,
    caller,
  };
}
export type Runtime = ReturnType<typeof createRuntime>;
