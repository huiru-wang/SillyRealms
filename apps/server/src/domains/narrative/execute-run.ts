import type { Agent, AgentMessage } from '@earendil-works/pi-agent-core';
import { convertToLlm } from '@earendil-works/pi-coding-agent';
import { measureContext, type MessageSource, type ContextService } from '../context/index.js';
import type { SessionService, RequestMetrics, ContextActivation } from '../sessions/index.js';
import type { RunWritePermit } from '../../infrastructure/cache/index.js';
import { AppError } from '../../platform/errors.js';
import { raceAbort } from '../../platform/race-abort.js';
import { providerErrorCode } from '../models/index.js';
import { configureNarrativeAgent } from './execute.js';
import { recordRun, type PublishProgress } from './record-run.js';
import { requestActivation, sessionTranscript } from './messages.js';
import type { Preset } from '../presets/index.js';
import { createInputMeter } from './input-budget.js';
import { createCompactor, requestBudget } from './compaction.js';
import { measuredStream } from './usage.js';
import { promptAgent } from '../../module/agent/index.js';

export type RunResult = { metrics: RequestMetrics; activation?: ContextActivation };
type Execution = {
  sessions: SessionService; context: ContextService; agent: Agent;
  permit: RunWritePermit; userEntryId: string; config: { presetId: string; modelConfigId: string; contextStrategy: Preset['config']['contextStrategy'] }; signal: AbortSignal;
  result: RunResult; publish: PublishProgress;
};

export async function executeRun({ sessions, context, agent, permit, userEntryId, config, signal, result, publish }: Execution) {
  const prepared = await context.prepareSessionMessages(permit.sessionId, { presetId: config.presetId, input: { entryId: userEntryId }, signal });
  signal.throwIfAborted();
  let ids: string[];
  try { ids = sessions.appendMaterials(permit, prepared.loadedMaterials); }
  catch { throw new AppError('MESSAGE_PERSIST_FAILED'); }
  const { messages, entries, materialRefs } = sessionTranscript(prepared, ids);
  const recorder = recordRun(sessions, permit, entries, publish, signal);
  const stream = agent.streamFunction;
  const policy = config.contextStrategy;
  const budget = requestBudget(agent.state.model, policy);
  const meter = createInputMeter(entries, agent.state.model);
  const previous = sessions.latestMainRequest(permit.sessionId);
  const presets = prepared.diagnostics.nodes.filter(node => node.included && node.kind !== 'context');
  const compact = createCompactor({ agent, stream, sessions, permit, entries, userEntryId, meter, policy,
    metrics: result.metrics, publish, signal, presetNodes: () => presets.map(node => ({
      name: node.name, tokens: node.messageIndexes.reduce((sum, index) => sum + meter.size(messages[index]!), 0),
    })) });
  const sources = new Map<AgentMessage, MessageSource>(messages.map((message, index) => [message, prepared.rows[index]!.source]));
  let composition = prepared.composition;
  let failure: unknown, overflow = false, forceCompaction = false, producedOutput = false;
  let requestMessages: AgentMessage[] = messages;
  let baseline: ReturnType<typeof meter.baseline>;
  // Pi translates thrown hooks into an assistant error. Retain the domain error for settlement.
  const key = agent.getApiKey;
  agent.getApiKey = async provider => {
    try { return await raceAbort(Promise.resolve(key?.(provider)), signal); }
    catch (error) { failure = error; throw error; }
  };
  configureNarrativeAgent(agent, prepared, signal);
  agent.finishTurn = ({ message }) => message.role === 'assistant' && message.stopReason === 'length'
    ? { action: 'end' } : undefined;
  agent.prepareRequest = async ({ context: current }) => {
    try {
      signal.throwIfAborted();
      const measured = result.metrics.requests.length ? result.metrics : previous;
      const estimate = meter.estimate(current.messages, measured);
      const next = await compact(current.messages, estimate, forceCompaction);
      forceCompaction = false;
      requestMessages = [...next];
      baseline = meter.baseline(next);
      composition = measureContext(next.flatMap(message => {
        const source = message.role === 'compactionSummary' ? 'summary'
          : sources.get(message) ?? (entries.has(message) ? 'history' : 'system');
        return convertToLlm([message]).map(item => ({ source, content: item.content }));
      }));
      return { context: { ...current, messages: next } };
    } catch (error) {
      failure ??= error instanceof AppError ? error : new AppError('SUMMARY_FAILED');
      throw error;
    }
  };
  const measured = measuredStream(stream, result.metrics, () => {
    result.activation = requestActivation(requestMessages, prepared.residentMaterials, materialRefs);
    recorder.startRequest();
    overflow = false;
    producedOutput = false;
    const request = result.metrics.requests.at(-1)!;
    request.effectiveInputLimit = budget.input;
    result.metrics.context = { requestId: request.requestId, apiModelConfigId: config.modelConfigId,
      contextWindowTokens: agent.state.model.contextWindow, baseline, contextComposition: composition };
  }, () => { overflow = true; });
  agent.streamFunction = (model, input, options) => measured(model, input,
    { ...options, maxTokens: budget.output });
  const prompt = (input: AgentMessage[]) => promptAgent(agent, input, { signal, onEvent(event) {
    if (failure) return;
    if (event.type === 'tool_execution_start' ||
        (event.type === 'message_update' && event.assistantMessageEvent.type === 'text_delta' && event.assistantMessageEvent.delta)) producedOutput = true;
    try { recorder.onEvent(event); }
    catch (error) { failure = error instanceof AppError ? error : new AppError('MESSAGE_PERSIST_FAILED'); throw error; }
  } });
  let reply = await prompt(messages);
  if (!failure && !signal.aborted && !producedOutput && reply.stopReason === 'error' &&
      !reply.content.some(block => block.type === 'toolCall' || (block.type === 'text' && block.text)) &&
      (overflow || providerErrorCode(reply) === 'PROVIDER_CONTEXT_WINDOW_EXCEEDED')) {
    forceCompaction = true;
    // Resume exactly the rejected request. Its transcript includes any completed tools.
    recorder.pauseRecording();
    agent.state.messages = [];
    reply = await prompt(requestMessages);
  }
  if (failure) throw failure;
  signal.throwIfAborted();
  if (reply.stopReason === 'length') return 'output_limit_reached';
  if (reply.stopReason === 'aborted') return 'provider_aborted';
  if (reply.stopReason === 'error') throw new AppError(overflow ? 'PROVIDER_CONTEXT_WINDOW_EXCEEDED' : providerErrorCode(reply));
  if (reply.stopReason !== 'stop') return 'output_incomplete';
  if (!reply.content.some(item => item.type === 'text' && item.text.trim())) return 'model_output_invalid';
  return null;
}
