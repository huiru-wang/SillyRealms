import {resolveStageCaller} from './caller.js';
import { randomUUID } from 'node:crypto';
import type { Agent } from '@earendil-works/pi-agent-core';
import { effectiveAgentOptions, checkAgentPayload } from '../../module/agent/options.js';
import type { AgentCaller, AgentRequest, AgentStages, TextResult } from '@sillyrealms/sdk/agent-contract';
import type { EventHub } from '../../infrastructure/events/event-hub.js';
import type { RuntimeCache } from '../../infrastructure/cache/index.js';
import { promptAgent } from '../../module/agent/index.js';
import { AppError } from '../../platform/errors.js';
import { raceAbort } from '../../platform/race-abort.js';
import { requireNarrativeModelId } from '../../shared/narrative-model.js';
import type { ContextService, SessionContext } from '../context/index.js';
import { hasInputUsageReport, normalizeUsage, providerErrorCode } from '../models/index.js';
import type { PluginService } from '../plugins/index.js';
import type { SessionService } from '../sessions/index.js';
import { AgentLog } from './agent-log.js';
import type { AgentBinding } from './request.js';

type Dependencies = {
  createAgent: (modelConfigId: string) => Agent; context: ContextService; events: EventHub;
  sessions: Pick<SessionService, 'require'>; plugins: Pick<PluginService, 'requireStagePlugin'>;
  cache: Pick<RuntimeCache, 'hasActiveRun'>;
};

function resolveCaller(binding: AgentBinding, worldId: string, plugins: Dependencies['plugins']): AgentCaller {
  return binding.kind === 'system' ? {kind:'system', ownerId:'sr'} : resolveStageCaller(binding,worldId,plugins);
}

function stopped(signal: AbortSignal) {
  if (signal.reason?.name === 'TimeoutError') return new AppError('AGENT_TIMEOUT');
  if (signal.reason === 'server_shutdown') return new AppError('SERVER_SHUTTING_DOWN');
  return new AppError('RUN_STOPPED');
}

async function prepareMessages(context: ContextService, sessionId: string, input: AgentRequest['context'], signal: AbortSignal) {
  if (input.kind === 'session') {
    const snapshot = context.getSessionContext(sessionId);
    const text = await context.renderTemplate(snapshot, input.input, { signal });
    return context.buildSessionMessages(snapshot, { input: { text }, presetId: input.presetId, activeMaterial: false, signal });
  }
  return context.renderMessages(sessionId, input, { signal });
}

export function createRunAgent({createAgent, context, sessions, plugins, events, cache}: Dependencies) {
  return async (sessionId: string, binding: AgentBinding, request: AgentRequest, signal: AbortSignal, trace?: Pick<AgentCaller,'commandId'|'commandExecutionId'>,
    runUpdate?: { snapshot: SessionContext; previousRunState: Record<string, unknown> }): Promise<TextResult> => {
    if (signal.aborted) throw stopped(signal);
    const session = sessions.require(sessionId);
    const input = request.context;
    const caller = {...resolveCaller(binding, session.worldId, plugins), ...trace};
    const invocationId = randomUUID();
    const log = AgentLog.open(invocationId, sessionId, caller, input.kind);
    let settled = false;
    try {
      if (!runUpdate && input.kind === 'session' && cache.hasActiveRun(sessionId)) throw new AppError('RUN_ALREADY_ACTIVE');
      const modelConfigId = request.modelConfigId ?? requireNarrativeModelId(session.runtimeConfig.apiModelConfigId);
      const agent = createAgent(modelConfigId), model = agent.state.model;
      const options = runUpdate
        ? { ...request.options, maxOutputTokens: Math.min(request.options.maxOutputTokens, model.maxTokens) }
        : request.options;
      const effective = effectiveAgentOptions(model, options);
      agent.state.thinkingLevel = effective.thinkingLevel;
      agent.finishTurn = () => ({action:'end'});
      const selected = {modelConfigId, providerId: model.provider, modelId: model.id};
      // Select the conversation and preset in the same turn as the model, before credential I/O.
      const [rows, apiKey] = await raceAbort(Promise.all([
        runUpdate && input.kind === 'session'
          ? context.buildRunUpdateMessages(runUpdate.snapshot, input.input, runUpdate.previousRunState, signal)
          : prepareMessages(context, sessionId, input, signal),
        agent.getApiKey?.(model.provider),
      ]), signal).catch(error => { throw signal.aborted ? stopped(signal) : error; });
      if (signal.aborted) throw stopped(signal);
      if (!apiKey) throw new AppError('CREDENTIAL_NOT_CONFIGURED');
      agent.getApiKey = async () => apiKey;

      if (binding.kind === 'plugin') resolveCaller(binding, session.worldId, plugins);
      const prefix = caller.kind === 'world' ? 'world' : caller.ownerId;
      let seq = 0;
      function emit<K extends keyof AgentStages>(phase: K, data: AgentStages[K]) {
        events.publish(sessionId, {event: prefix + '.run.' + phase, data: {
          sessionId, invocationId, caller, action: 'capabilities.runAgent', contextKind: input.kind,
          seq: ++seq, timestamp: Date.now(), ...data,
        }});
      }

      let offset = 0, requested = false, reported = false, overflow = false;
      let optionError: AppError | undefined;
      const usage = {knownUsage: {inputTokens:0, outputTokens:0, totalTokens:0, cacheReadTokens:0, cacheWriteTokens:0},
        recordedRequestCount:0, unknownUsageRequestCount:0};
      const stream = agent.streamFunction;
      agent.streamFunction = (source, transcript, options) => {
        signal.throwIfAborted();
        if (requested) throw new AppError('MODEL_OUTPUT_INVALID');
        requested = true;
        usage.recordedRequestCount = usage.unknownUsageRequestCount = 1;
        log?.request(source, transcript.messages, effective);
        return stream(source, transcript, {...options, maxTokens:effective.maxOutputTokens, maxRetries:0, temperature:effective.temperature,
          onPayload(payload) {
            try { checkAgentPayload(model.api, payload, effective); }
            catch (cause) {
              if (cause instanceof AppError) optionError = cause;
              usage.recordedRequestCount = usage.unknownUsageRequestCount = 0;
              throw cause;
            }
          },
          onProviderStreamEvent(raw) {
            reported ||= hasInputUsageReport(raw);
            overflow ||= providerErrorCode(raw) === 'PROVIDER_CONTEXT_WINDOW_EXCEEDED';
          },
        });
      };
      emit('created', {model:selected, effective});
      try {
        const reply = await raceAbort(promptAgent(agent, rows, { signal, onEvent(event) {
          if (settled || signal.aborted || event.type !== 'message_update') return;
          const delta = event.assistantMessageEvent;
          if (delta.type === 'text_delta' && delta.delta) {
            log?.delta(delta.delta);
            emit('delta', {messageIndex:0, offset, text:delta.delta});
            offset += delta.delta.length;
          }
        }}), signal);
        const measured = normalizeUsage(reply.usage, reported);
        if (measured) { usage.knownUsage = measured; usage.unknownUsageRequestCount = 0; }
        if (optionError) throw optionError;
        if (reply.stopReason === 'error') throw new AppError(overflow ? 'PROVIDER_CONTEXT_WINDOW_EXCEEDED' : providerErrorCode(reply));
        if (reply.stopReason === 'aborted') throw new AppError('RUN_STOPPED');
        if (reply.content.some(part => part.type === 'toolCall')) throw new AppError('MODEL_OUTPUT_INVALID');
        if (reply.stopReason !== 'stop' && reply.stopReason !== 'length') throw new AppError('MODEL_OUTPUT_INCOMPLETE');
        const text = reply.content.flatMap(part => part.type === 'text' ? [part.text] : []).join('');
        if (reply.stopReason === 'stop' && !text.trim()) throw new AppError('MODEL_OUTPUT_INVALID');
        emit('usage', {usage});
        emit('completed', {finishReason:reply.stopReason});
        log?.completed(text, reply.stopReason, usage);
        return {invocationId, text, model:selected, effective, usage, finishReason:reply.stopReason};
      } catch (cause) {
        const error = signal.aborted ? stopped(signal) : cause instanceof AppError ? cause : new AppError('PROVIDER_ERROR');
        const stopReasons = {RUN_STOPPED:'cancelled', AGENT_TIMEOUT:'timeout', SERVER_SHUTTING_DOWN:'server_shutdown'};
        const reason = Object.hasOwn(stopReasons, error.code) ? stopReasons[error.code as keyof typeof stopReasons] : error.code.toLowerCase();
        emit('usage', {usage});
        emit('stopped', {stop_reason:reason, code:error.code});
        log?.stopped(error.code, reason, usage);
        throw error;
      } finally { settled = true; }
    } catch (cause) {
      if (!settled) log?.rejected(cause instanceof AppError ? cause.code : 'INTERNAL_ERROR');
      throw cause;
    }
  };
}
export type RunAgent = ReturnType<typeof createRunAgent>;
