import { randomUUID } from 'node:crypto';
import type { AgentEvent, AgentMessage } from '@earendil-works/pi-agent-core';
import type { AssistantMessage } from '@earendil-works/pi-ai';
import type { RunWritePermit } from '../../infrastructure/cache/index.js';
import type { AppEventData } from '../../shared/events.js';
import type { ContextActivation, SessionService } from '../sessions/index.js';

type ProgressName = 'run.delta' | 'run.tool' | 'run.summarizing' | 'run.summarized';
export type PublishProgress = <K extends ProgressName>(event: K, data: Omit<AppEventData[K],
  'sessionId' | 'runId' | 'provider' | 'model' | 'timestamp'>) => void;

export function recordRun(sessions: SessionService, permit: RunWritePermit, entries: Map<AgentMessage,string>,
  activation: ContextActivation, publish: PublishProgress, signal: AbortSignal) {
  let generating = false, activeTools = 0;
  let output: { id: string; text: string } | undefined;
  function append(text: string, timestamp: number) {
    const offset = output?.text.length ?? 0;
    if (!output) {
      const id = randomUUID();
      sessions.appendAssistant(permit, { id, parentId: sessions.require(permit.sessionId).tipEntryId, timestamp,
        payload: { message: { role: 'assistant', content: text, timestamp } } }, 'streaming');
      output = { id, text };
    } else {
      output.text += text;
      sessions.updateAssistant(permit, output.id, output.text, 'streaming');
    }
    publish('run.delta', { messageId: output.id, offset, status: 'streaming',
      messages: [{ role: 'assistant', delta: { content: text } }] });
  }
  function finish(message: AssistantMessage) {
    let text = message.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('');
    const status = signal.aborted || ['error','aborted','length'].includes(message.stopReason) ? 'partial' : 'complete';
    let saved = message;
    if (status === 'partial' && !text && output?.text) {
      text = output.text;
      saved = { ...message, content: [...message.content, { type: 'text', text }] };
    }
    if (!output && text) append(text, message.timestamp);
    if (output) {
      const { id, text: previous } = output;
      sessions.saveModelMessage(permit, id, saved, status);
      entries.set(message, id);
      publish('run.delta', { messageId: id, offset: previous.length, status,
        messages: [{ role: 'assistant', delta: { content: '' }, snapshot: { content: text } }] });
      output = undefined;
    } else if (message.content.some(block => block.type === 'toolCall')) {
      const id = randomUUID();
      sessions.saveModelMessage(permit, id, message);
      entries.set(message, id);
    }
  }
  return {
    pauseRecording() { generating = false; },
    startRequest() { generating = true; },
    onEvent(event: AgentEvent) {
      // Pi announces every supplied prompt (including assistant history) before its first request.
      if (!generating) return;
      if (event.type === 'message_update' && event.assistantMessageEvent.type === 'text_delta') {
        const { delta, partial } = event.assistantMessageEvent;
        if (delta) append(delta, partial.timestamp);
      } else if (event.type === 'message_end') {
        const message = event.message;
        if (message.role === 'assistant') finish(message);
        if (message.role === 'toolResult') {
          const id = randomUUID();
          sessions.saveModelMessage(permit, id, message);
          entries.set(message, id);
          if (!message.isError && message.toolName === 'read_materials' && Array.isArray(message.details)) {
            for (const item of message.details) {
              const ids = item.role === 'character' ? activation.characters : activation.lorebook;
              if (!ids.includes(item.materialId)) ids.push(item.materialId);
            }
          }
        }
      } else if (event.type === 'tool_execution_start') {
        if (++activeTools === 1) publish('run.tool', { active: true });
      } else if (event.type === 'tool_execution_end') {
        if (activeTools > 0 && --activeTools === 0) publish('run.tool', { active: false });
      }
    },
  };
}
