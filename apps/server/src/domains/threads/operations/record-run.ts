import type { ToolView } from '@sillyrealms/sdk/tool-contract';
import { AppError } from '../../../platform/errors.js';
import { invalidCallIds, toolLabel, publicThinking, visibleText } from '../../../shared/transcript.js';
import type { ToolDisplays } from '../../../module/agent/definitions.js';
import { randomUUID } from 'node:crypto';
import type { AgentEvent, AgentMessage } from '@earendil-works/pi-agent-core';
import type { AssistantMessage } from '@earendil-works/pi-ai';
import type { RunWritePermit } from '../../../infrastructure/cache/index.js';
import type { AppEventData } from '../../../shared/events.js';
import { finishedTool } from '../transcript.js';
import type { ToolMeta } from '../entry.js';
import type { ThreadService } from '../service.js';

type ProgressName = 'run.delta' | 'run.tool' | 'run.summarizing' | 'run.summarized';
export type PublishProgress = <K extends ProgressName>(
  event: K,
  data: Omit<AppEventData[K], 'sessionId' | 'runId' | 'provider' | 'model' | 'timestamp'>,
) => void;

export function recordRun(
  sessions: ThreadService,
  permit: RunWritePermit | undefined,
  entries: Map<AgentMessage, string>,
  publish: PublishProgress,
  signal: AbortSignal,
  displays: ToolDisplays,
) {
  let generating = false,
    publishedOutput = false;
  let output: { id: string; text: string; reasoning: string } | undefined;
  const batch = new Map<string, { view: ToolView; meta?: ToolMeta }>();

  function append(text: string, reasoning: string, message: AssistantMessage) {
    const offset = output?.text.length ?? 0;
    const reasoningOffset = output?.reasoning.length ?? 0;
    const delta = { content: text, ...(reasoning && { reasoning_content: reasoning }) };
    output ??= { id: randomUUID(), text: '', reasoning: '' };
    if (permit) sessions.saveAssistant(permit, { id: output.id, message, status: 'streaming' });
    output.text += text;
    output.reasoning += reasoning;
    publishedOutput = true;
    publish('run.delta', {
      messageId: output.id,
      offset,
      ...(output.reasoning && { reasoningOffset }),
      status: 'streaming',
      messages: [{ role: 'assistant', delta }],
    });
  }

  function finish(message: AssistantMessage) {
    const calls = message.content.filter((b) => b.type === 'toolCall');
    const invalid = invalidCallIds(calls);
    const status =
      invalid || signal.aborted || ['error', 'aborted', 'length'].includes(message.stopReason) ? 'partial' : 'complete';
    const body = visibleText(message.content),
      thinking = publicThinking(message.content);
    const textSuffix = status === 'partial' && !body ? output?.text : undefined;
    const thinkingSuffix =
      status === 'partial' &&
      output?.reasoning.startsWith(thinking) &&
      !message.content.some((b) => b.type === 'thinking' && b.redacted)
        ? output.reasoning.slice(thinking.length)
        : undefined;
    const text = body + (textSuffix ?? ''),
      reasoning = thinking + (thinkingSuffix ?? '');
    if (!output && (text || reasoning)) append(text, reasoning, message);
    if (!output && !message.content.length) return;
    const id = output?.id ?? randomUUID();
    if (permit)
      sessions.saveAssistant(permit, {
        id,
        message,
        status,
        ...(invalid && { invalidCalls: true }),
        ...((textSuffix || thinkingSuffix) && {
          partialDisplay: {
            ...(textSuffix && { textSuffix }),
            ...(thinkingSuffix && { thinkingSuffix }),
          },
        }),
      });
    entries.set(message, id);
    if (output) {
      publish('run.delta', {
        messageId: id,
        offset: output.text.length,
        ...(output.reasoning && { reasoningOffset: output.reasoning.length }),
        status,
        messages: [
          {
            role: 'assistant',
            delta: { content: '' },
            snapshot: { content: text, ...(reasoning && { reasoning_content: reasoning }) },
          },
        ],
      });
      output = undefined;
    }
    if (invalid) throw new AppError('MODEL_OUTPUT_INVALID');
    if (calls.length) {
      const tools: ToolView[] = permit
        ? sessions.getRun(permit.sessionId, permit.runId).tools
        : calls.map((call, order) => ({
            assistantEntryId: id,
            assistantSeq: entries.size,
            order,
            toolCallId: call.id,
            afterMessageId: id,
            label: toolLabel(call.name),
            summary: '执行中',
            status: 'running',
          }));
      for (const view of tools) if (view.assistantEntryId === id) batch.set(view.toolCallId, { view });
    }
  }

  function pending(id: string) {
    const call = batch.get(id);
    if (!call) throw new AppError('INVALID_NARRATIVE_HISTORY');
    return call;
  }

  return {
    pauseRecording() {
      generating = false;
    },
    startRequest() {
      generating = true;
      publishedOutput = false;
    },
    hasPublishedOutput() {
      return publishedOutput;
    },
    assertBatchClosed() {
      if (batch.size) throw new AppError('MODEL_OUTPUT_INVALID');
    },
    onEvent(event: AgentEvent) {
      // Pi announces all supplied history before the first real request.
      if (!generating) return;
      if (event.type === 'message_update') {
        const update = event.assistantMessageEvent;
        if (update.type === 'text_delta' && update.delta) append(update.delta, '', update.partial);
        if (update.type === 'thinking_delta' && update.delta) {
          const block = update.partial.content[update.contentIndex];
          if (block?.type === 'thinking' && !block.redacted) append('', update.delta, update.partial);
        }
      } else if (event.type === 'message_end') {
        const message = event.message;
        if (message.role === 'assistant') finish(message);
        if (message.role === 'toolResult') {
          const { view, meta } = pending(message.toolCallId);
          if (!meta) throw new AppError('INVALID_NARRATIVE_HISTORY');
          const saved = permit
            ? sessions.appendToolResult(permit, message, meta)
            : { id: randomUUID(), inserted: true };
          entries.set(message, saved.id);
          batch.delete(message.toolCallId);
          if (saved.inserted) publish('run.tool', { tool: finishedTool(view, saved.id, meta) });
        }
      } else if (event.type === 'tool_execution_start') {
        publishedOutput = true;
        publish('run.tool', { tool: { ...pending(event.toolCallId).view } });
      } else if (event.type === 'tool_execution_end') {
        // End events can arrive out of order. Only message_end commits a result.
        const call = pending(event.toolCallId);
        const { assistantEntryId, order, label } = call.view;
        const status = !event.isError ? 'success' : signal.aborted ? 'interrupted' : 'failed';
        const display =
          status === 'success'
            ? displays.get(event.toolName)?.(event.result)
            : { label, summary: status === 'failed' ? '执行失败' : '已中断' };

        call.meta = { assistantEntryId, order, status, source: 'pi', display: display ?? { label, summary: '已完成' } };
      }
    },
  };
}
