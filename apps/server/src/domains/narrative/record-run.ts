import { randomUUID } from 'node:crypto';
import type { AgentEvent, AgentMessage } from '@earendil-works/pi-agent-core';
import type { AssistantMessage } from '@earendil-works/pi-ai';
import type { RunWritePermit } from '../../infrastructure/cache/index.js';
import type { AppEventData } from '../../shared/events.js';
import { publicThinking, type SessionService } from '../sessions/index.js';

type ProgressName = 'run.delta' | 'run.tool' | 'run.summarizing' | 'run.summarized';
export type PublishProgress = <K extends ProgressName>(event: K, data: Omit<AppEventData[K],
  'sessionId' | 'runId' | 'provider' | 'model' | 'timestamp'>) => void;

export function recordRun(sessions: SessionService, permit: RunWritePermit, entries: Map<AgentMessage,string>,
  publish: PublishProgress, signal: AbortSignal) {
  let generating = false, activeTools = 0;
  let publishedOutput = false;
  let output: { id: string; text: string; reasoning: string } | undefined;
  function append(text: string, reasoning: string, timestamp: number) {
    const offset = output?.text.length ?? 0;
    const reasoningOffset = output?.reasoning.length ?? 0;
    const delta = { content: text, ...(reasoning && { reasoning_content: reasoning }) };
    if (!output) {
      const id = randomUUID();
      sessions.appendAssistant(permit, { id, parentId: sessions.require(permit.sessionId).tipEntryId, timestamp,
        payload: { message: { role: 'assistant', ...delta, timestamp } } }, 'streaming');
      output = { id, text, reasoning };
    } else {
      output.text += text;
      output.reasoning += reasoning;
      sessions.updateAssistant(permit, output.id, output.text, 'streaming', output.reasoning || undefined);
    }
    publishedOutput = true;
    publish('run.delta', { messageId: output.id, offset, ...(output.reasoning && { reasoningOffset }), status: 'streaming',
      messages: [{ role: 'assistant', delta }] });
  }
  function finish(message: AssistantMessage) {
    let text = message.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('');
    const status = signal.aborted || ['error','aborted','length'].includes(message.stopReason) ? 'partial' : 'complete';
    let saved = message;
    if (status === 'partial' && !text && output?.text) {
      text = output.text;
      saved = { ...message, content: [...message.content, { type: 'text', text }] };
    }
    const finalThinking = publicThinking(message.content);
    // An interrupted provider may return a shorter final block than it already streamed.
    const retained = status === 'partial' && output?.reasoning && output.reasoning.length > finalThinking.length
      && output.reasoning.startsWith(finalThinking) && !message.content.some(b => b.type === 'thinking' && b.redacted)
      ? output.reasoning : undefined;
    const reasoning = retained ?? finalThinking;
    if (!output && (text || reasoning)) append(text, reasoning, message.timestamp);
    if (output) {
      const { id, text: previous } = output;
      sessions.saveModelMessage(permit, id, saved, status, retained);
      entries.set(message, id);
      publish('run.delta', { messageId: id, offset: previous.length, ...(output.reasoning && { reasoningOffset: output.reasoning.length }), status,
        messages: [{ role: 'assistant', delta: { content: '' }, snapshot: { content: text, ...(reasoning && { reasoning_content: reasoning }) } }] });
      output = undefined;
    } else if (message.content.some(block => block.type === 'toolCall')) {
      const id = randomUUID();
      sessions.saveModelMessage(permit, id, message);
      entries.set(message, id);
    }
  }
  return {
    pauseRecording() { generating = false; },
    startRequest() { generating = true; publishedOutput = false; },
    hasPublishedOutput() { return publishedOutput; },
    onEvent(event: AgentEvent) {
      // Pi announces every supplied prompt (including assistant history) before its first request.
      if (!generating) return;
      if (event.type === 'message_update') {
        const update = event.assistantMessageEvent;
        if (update.type === 'text_delta' && update.delta) append(update.delta, '', update.partial.timestamp);
        if (update.type === 'thinking_delta' && update.delta) {
          const block = update.partial.content[update.contentIndex];
          if (block?.type === 'thinking' && !block.redacted) append('', update.delta, update.partial.timestamp);
        }
      } else if (event.type === 'message_end') {
        const message = event.message;
        if (message.role === 'assistant') finish(message);
        if (message.role === 'toolResult') {
          const id = randomUUID();
          sessions.saveModelMessage(permit, id, message);
          entries.set(message, id);
        }
      } else if (event.type === 'tool_execution_start') {
        publishedOutput = true;
        if (++activeTools === 1) publish('run.tool', { active: true });
      } else if (event.type === 'tool_execution_end') {
        if (activeTools > 0 && --activeTools === 0) publish('run.tool', { active: false });
      }
    },
  };
}
