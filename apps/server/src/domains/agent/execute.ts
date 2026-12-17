import type { Agent, AgentMessage } from '@earendil-works/pi-agent-core';
import { normalizeContext, toToolDeclaration } from '@earendil-works/pi-ai';
import { convertToLlm } from '@earendil-works/pi-coding-agent';
import { visibleText, invalidCallIds } from '../../shared/transcript.js';
import { randomUUID } from 'node:crypto';
import type { AgentEvent } from '@earendil-works/pi-agent-core';
import type { GenerationOptions } from '@sillyrealms/sdk/agent-contract';
import type { ExecutionStats, LastContext } from './usage.js';
import { effectiveAgentOptions, checkAgentPayload } from './options.js';
import { AppError } from '../../platform/errors.js';
import { raceAbort } from '../../platform/race-abort.js';
import { providerErrorCode } from '../../domains/models/index.js';
import { measuredStream } from './usage.js';
import { promptAgent } from './prompt.js';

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
  budget: { input: number; output: number };
  signal: AbortSignal;
  options?: GenerationOptions;
  modelConfigId: string;
  stats: ExecutionStats;
  recorder?: Recorder;
  composition: () => LastContext['contextComposition'];
  prepareNext: (batch: AgentMessage[], overflow: boolean) => Promise<AgentMessage[]>;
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
      if (message.role !== 'assistant' && message.role !== 'toolResult') return;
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
  budget,
  signal,
  options,
  modelConfigId,
  stats,
  recorder = transient(entries),
  composition,
  prepareNext,
}: Execution) {
  const model = agent.state.model;
  const effective = effectiveAgentOptions(model, { ...options, maxOutputTokens: budget.output });
  agent.state.thinkingLevel = effective.thinkingLevel;
  // Replacing Pi's transcript on continuation also replaces its implicit
  // tool delta. Declare the frozen executable set on every model request.
  const declarations = normalizeContext({ messages: [], tools: agent.state.tools.map(toToolDeclaration) }).messages;
  agent.convertToLlm = convertToLlm;
  const stream = agent.streamFunction;
  const pending: AgentMessage[] = [];
  let recording = false;
  let failure: unknown,
    overflow = false,
    forceCompaction = false;
  let requestMessages: AgentMessage[] = messages;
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
      if (pending.length || forceCompaction) {
        requestMessages = await prepareNext(pending.splice(0), forceCompaction);
        forceCompaction = false;
      }
      return { context: { ...current, messages: [...declarations, ...requestMessages] } };
    } catch (error) {
      failure ??= error instanceof AppError ? error : new AppError('SUMMARY_FAILED');
      throw error;
    }
  };
  const measured = measuredStream(
    stream,
    stats,
    () => {
      recording = true;
      recorder.startRequest();
      overflow = false;
      return {
        provider: model.provider,
        modelId: model.id,
        apiModelConfigId: modelConfigId,
        effectiveInputLimit: budget.input,
        contextWindowTokens: model.contextWindow,
        contextComposition: composition(),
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
          if (recording && event.type === 'message_end' && entries.has(event.message)) pending.push(event.message);
          if (
            event.type === 'message_end' &&
            recording &&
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
    }).catch((error) => {
      throw failure ?? error;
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
    recording = false;
    pending.length = 0;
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
