import { randomUUID } from 'node:crypto';
import { AppError } from '../../platform/errors.js';
import { cancellationReason, failureReason, type NarrativeStopReason } from '../../shared/turn-outcome.js';
import type { ContextActivation, RequestMetrics } from '../sessions/index.js';
import type { NarrativeEvent, NarrativeSettlement, RunEventFields } from './events.js';
import type { NarrativeDependencies, NarrativeExecution } from './types.js';

export async function executeNarrative(dependencies: NarrativeDependencies, execution: NarrativeExecution): Promise<NarrativeSettlement | null> {
  const { sessions, events } = dependencies;
  const { sessionId, runId, userMessage, tipEntryId, provider, model, prepared, getApiKey, signal, log, writePermit } = execution;
  const fields = (): RunEventFields => ({ runId, sessionId, provider, model, timestamp: Date.now() });
  const publish = (event: NarrativeEvent) => events.publish(sessionId, event);
  publish({ event: 'run.created', data: { ...fields(), messages: [userMessage], tipEntryId } });
  let stopReason: NarrativeStopReason | undefined, activation: ContextActivation | undefined;
  let metrics: RequestMetrics | null = null;
  try {
    const context = await prepared;
    signal.throwIfAborted();
    if (!context.ok) {
      log.event('context.failed', context.failure.code, context.failure.detail);
      stopReason = context.failure.code === 'SUMMARY_FAILED' ? 'summary_failed' : failureReason(new AppError(context.failure.code), false);
    } else {
      activation = context.activation;
      const { messageCount, estimatedInputTokens, inputBudget } = context.diagnostics;
      log.event('context.ready', messageCount + ' 条消息', estimatedInputTokens + '/' + inputBudget + ' tokens');
      const key = await getApiKey(context.request.credentialRef);
      signal.throwIfAborted();
      let messageId: string | null = null, previous = '';
      let pendingMaterials = context.loadedMaterials;
      let committedReadActivation: ContextActivation | undefined;
      const result = await dependencies.executeAgent(context.request, key, signal, context.materialReader, {
        round: log.round,
        text(content, status) {
          let id: string;
          try {
            id = dependencies.transaction(() => {
              if (pendingMaterials.length) sessions.appendMaterials(writePermit, pendingMaterials);
              if (messageId) return sessions.updateAssistant(writePermit, messageId, content, status);
              const timestamp = Date.now();
              return sessions.appendAssistant(writePermit, {
                id: randomUUID(), parentId: sessions.require(sessionId).tipEntryId, timestamp,
                payload: { message: { role: 'assistant', timestamp, content } },
              }, status);
            });
          } catch {
            activation = committedReadActivation;
            throw new AppError('MESSAGE_PERSIST_FAILED');
          }
          pendingMaterials = [];
          if (status !== 'streaming') log.event(status === 'partial' ? 'assistant.partial' : 'assistant.reply', content);
          const offset = previous.length;
          const final = status !== 'streaming';
          publish({ event: 'run.delta', data: { ...fields(), messageId: id, offset, status,
            messages: [{ role: 'assistant', delta: { content: content.slice(offset) }, ...(final ? { snapshot: { content } } : {}) }] } });
          messageId = final ? null : id;
          previous = final ? '' : content;
        },
        toolStart(name, args) {
          log.toolStart(name, args);
          publish({ event: 'run.tool', data: { ...fields(), active: true } });
        },
        toolEnd(name, result, isError, reads) {
          log.toolResult(name, result, isError);
          if (reads.length) {
            try {
              // A pure tool call may precede any assistant text. Commit the initial keyword snapshots first.
              sessions.appendMaterials(writePermit, [...pendingMaterials, ...reads]);
            } catch {
              activation = committedReadActivation;
              throw new AppError('MESSAGE_PERSIST_FAILED');
            }
            pendingMaterials = [];
            for (const material of reads) {
              const ids = context.activation[material.role === 'character' ? 'characters' : 'lorebook'];
              if (!ids.includes(material.materialId)) ids.push(material.materialId);
            }
            committedReadActivation = context.activation;
          }
          publish({ event: 'run.tool', data: { ...fields(), active: false } });
        },
      });
      if (previous) log.event('assistant.partial', previous);
      metrics = result.metrics && { ...result.metrics, context: { ...context.request.context, requestId: result.metrics.requests[0]!.requestId } };
      stopReason = result.stopReason;
    }
  } catch (error) {
    stopReason = failureReason(error, false);
  }
  if (signal.aborted) stopReason = cancellationReason(signal);
  let saved;
  try {
    saved = sessions.settleRun(writePermit, stopReason ?? null, metrics, activation);
  } catch (error) {
    if (error instanceof AppError && ['SESSION_NOT_FOUND','RUN_NOT_FOUND','SESSION_WRITE_LOCKED'].includes(error.code)) {
      log.finish('run.unsettled', error.code);
      return null;
    }
    log.event('run.settlement_failed', error);
    saved = sessions.settleRun(writePermit, 'message_persist_failed', null);
  }
  const usageEvent = { event: 'run.usage' as const, data: { ...fields(), usage: saved.usage } };
  const data = { ...fields(), savedMessageIds: saved.savedMessageIds, tipEntryId: saved.tipEntryId };
  return {
    notifications: saved.activationSaved ? [{ event: 'session.context_activation.updated', data: { sessionId, runId } }] : [],
    usage: usageEvent,
    terminal: saved.stopReason === null ? { event: 'run.completed', data } : { event: 'run.stopped', data: { ...data, stop_reason: saved.stopReason } },
  };
}
