import type { Agent, AgentMessage } from '@earendil-works/pi-agent-core';
import { convertToLlm } from '@earendil-works/pi-coding-agent';
import { measureContext, type MessageSource } from '../../shared/composition.js';
import { visibleText, invalidCallIds } from '../../shared/transcript.js';
import { randomUUID } from 'node:crypto';
import type { AgentEvent } from '@earendil-works/pi-agent-core';
import type { AgentRequest } from '@sillyrealms/sdk/agent-contract';
import type { AgentDefinition } from './definitions.js';
import type { ExecutionStats, LastContext } from './usage.js';
import { effectiveAgentOptions, checkAgentPayload } from './options.js';
import { AppError } from '../../platform/errors.js';
import { raceAbort } from '../../platform/race-abort.js';
import { providerErrorCode } from '../../domains/models/index.js';
import { createInputMeter } from './input-budget.js';
import { createCompactor, requestBudget } from './compaction.js';
import { measuredStream } from './usage.js';
import { promptAgent } from '../../module/agent/index.js';

type Recorder = {
  assertBatchClosed(): void;
  startRequest(): void;
  pauseRecording(): void;
  hasPublishedOutput(): boolean;
  onEvent(event: AgentEvent): void;
};
type Execution = {
  agent: Agent;
  messages: AgentMessage[];
  entries: Map<AgentMessage, string>;
  userEntryId: string;
  sources: Map<AgentMessage, MessageSource>;
  scopeId?: string;
  signal: AbortSignal;
  options?: AgentRequest['options'];
  policy: AgentDefinition['contextStrategy'];
  modelConfigId: string;
  stats: ExecutionStats;
  previous?: LastContext;
  recorder?: Recorder;
  onRequest?: (messages: AgentMessage[]) => void;
  onCut?: Parameters<typeof createCompactor>[0]['onCut'];
  onSummary?: () => void;
  fixedNodes?: { name: string; messageIndexes: number[] }[];
};

// Temporary execution keeps only the current Pi transcript in memory.
function transient(entries: Map<AgentMessage, string>): Recorder {
  let active = false,
    output = false;
  return {
    startRequest() {
      active = true;
      output = false;
    },
    pauseRecording() {
      active = false;
    },
    assertBatchClosed() {},
    hasPublishedOutput: () => output,
    onEvent(event) {
      if (!active) return;
      if (
        event.type === 'tool_execution_start' ||
        (event.type === 'message_update' && ['text_delta', 'thinking_delta'].includes(event.assistantMessageEvent.type))
      )
        output = true;
      if (event.type !== 'message_end') return;
      const message = event.message;
      if (message.role === 'assistant' && invalidCallIds(message.content.filter((item) => item.type === 'toolCall')))
        throw new AppError('MODEL_OUTPUT_INVALID');
      entries.set(message, randomUUID());
    },
  };
}

export async function execute({
  agent,
  messages,
  entries,
  userEntryId,
  sources,
  scopeId = randomUUID(),
  signal,
  options,
  policy,
  modelConfigId,
  stats,
  previous,
  recorder = transient(entries),
  onRequest,
  onCut = () => {},
  onSummary = () => {},
  fixedNodes = [],
}: Execution) {
  const model = agent.state.model;
  const effective = effectiveAgentOptions(model, {
    ...options,
    maxOutputTokens: options?.maxOutputTokens ?? Math.min(policy.maxOutputTokens, model.maxTokens),
  });
  agent.state.thinkingLevel = effective.thinkingLevel;
  agent.convertToLlm = convertToLlm;
  policy = { ...policy, maxOutputTokens: effective.maxOutputTokens };
  const stream = agent.streamFunction;
  const budget = requestBudget(model, policy);
  const meter = createInputMeter(entries, model);
  const compact = createCompactor({
    agent,
    stream,
    scopeId,
    onCut,
    onSummary,
    entries,
    userEntryId,
    meter,
    policy,
    metrics: stats,
    signal,
    fixedNodes: () =>
      fixedNodes.map((node) => ({
        name: node.name,
        tokens: node.messageIndexes.reduce((sum, index) => sum + meter.size(messages[index]!), 0),
      })),
  });
  let composition = measureContext([]);
  let failure: unknown,
    overflow = false,
    forceCompaction = false;
  let requestMessages: AgentMessage[] = messages;
  let baseline: ReturnType<typeof meter.baseline>;
  // Pi translates thrown hooks into an assistant error. Retain the domain error for settlement.
  const key = agent.getApiKey;
  agent.getApiKey = async (provider) => {
    try {
      return await raceAbort(Promise.resolve(key?.(provider)), signal);
    } catch (error) {
      failure = error;
      throw error;
    }
  };
  agent.finishTurn = ({ message }) =>
    message.role === 'assistant' && message.stopReason === 'length' ? { action: 'end' } : undefined;
  agent.prepareRequest = async ({ context: current }) => {
    try {
      signal.throwIfAborted();
      recorder.assertBatchClosed();
      const measured = stats.latest ?? previous;
      const estimate = meter.estimate(current.messages, measured);
      const next = await compact(current.messages, estimate, forceCompaction);
      forceCompaction = false;
      requestMessages = [...next];
      baseline = meter.baseline(next);
      composition = measureContext(
        next.flatMap((message) => {
          const source =
            message.role === 'compactionSummary'
              ? 'summary'
              : (sources.get(message) ?? (entries.has(message) ? 'history' : 'system'));
          return convertToLlm([message]).map((item) => ({ source, content: item.content }));
        }),
      );
      return { context: { ...current, messages: next } };
    } catch (error) {
      failure ??= error instanceof AppError ? error : new AppError('SUMMARY_FAILED');
      throw error;
    }
  };
  const measured = measuredStream(
    stream,
    stats,
    () => {
      try {
        onRequest?.(requestMessages);
      } catch (error) {
        failure = error;
        throw error;
      }
      recorder.startRequest();
      overflow = false;
      return {
        provider: model.provider,
        modelId: model.id,
        apiModelConfigId: modelConfigId,
        effectiveInputLimit: budget.input,
        contextWindowTokens: model.contextWindow,
        baseline,
        contextComposition: composition,
        inputTokens: null,
        cacheReadTokens: null,
      };
    },
    () => {
      overflow = true;
    },
  );
  agent.streamFunction = (source, input, params) =>
    measured(source, input, {
      ...params,
      maxTokens: budget.output,
      temperature: effective.temperature,
      onPayload(payload) {
        try {
          checkAgentPayload(source.api, payload, effective);
        } catch (error) {
          failure = error;
          throw error;
        }
      },
    });
  const prompt = (input: AgentMessage[]) =>
    promptAgent(agent, input, {
      signal,
      onEvent(event) {
        if (failure) return;
        if (stats.persistenceError) {
          failure = new AppError('MESSAGE_PERSIST_FAILED');
          throw failure;
        }
        try {
          recorder.onEvent(event);
          if (
            event.type === 'message_end' &&
            !input.includes(event.message) &&
            event.message.role === 'assistant' &&
            event.message.content.some(
              (block) => block.type === 'toolCall' && !agent.state.tools.some((tool) => tool.name === block.name),
            )
          )
            throw new AppError('MODEL_OUTPUT_INVALID');
        } catch (error) {
          failure = error instanceof AppError ? error : new AppError('MESSAGE_PERSIST_FAILED');
          throw error;
        }
      },
    });
  let reply = await prompt(messages);
  if (
    !failure &&
    !signal.aborted &&
    !recorder.hasPublishedOutput() &&
    reply.stopReason === 'error' &&
    !reply.content.some((block) => block.type === 'toolCall' || (block.type === 'text' && block.text)) &&
    (overflow || providerErrorCode(reply) === 'PROVIDER_CONTEXT_WINDOW_EXCEEDED')
  ) {
    forceCompaction = true;
    // Resume exactly the rejected request. Its transcript includes any completed tools.
    recorder.pauseRecording();
    agent.state.messages = [];
    reply = await prompt(requestMessages);
  }
  if (failure) throw failure;
  signal.throwIfAborted();
  if (stats.persistenceError) throw new AppError('MESSAGE_PERSIST_FAILED');
  const text = visibleText(reply.content);
  if (reply.stopReason === 'length') return { text, finishReason: 'length' as const, usage: stats.usage };
  if (reply.stopReason === 'aborted') throw new AppError('RUN_STOPPED');
  if (reply.stopReason === 'error')
    throw new AppError(overflow ? 'PROVIDER_CONTEXT_WINDOW_EXCEEDED' : providerErrorCode(reply));
  if (reply.stopReason !== 'stop') throw new AppError('MODEL_OUTPUT_INCOMPLETE');
  if (!reply.content.some((item) => item.type === 'text' && item.text.trim()))
    throw new AppError('MODEL_OUTPUT_INVALID');
  return { text, finishReason: 'stop' as const, usage: stats.usage };
}
