import { runAgentLoop } from '@earendil-works/pi-agent-core';
import type { BindPiRequest } from '../../../infrastructure/pi/binding.js';
import { estimateTextTokens, messageOverheadTokens } from '../../../infrastructure/model/token-estimate.js';
import { emitModelDiagnostic } from '../../../infrastructure/model/diagnostics.js';
import { raceAbort, startModelRequest, type ModelCallMetrics } from '../../../infrastructure/model/collect.js';
import { AppError } from '../../../platform/errors.js';
import { cancellationReason, failureReason, type NarrativeStopReason } from '../../../shared/turn-outcome.js';
import type { ContextModelRequest, MaterialReader } from '../../context/index.js';
import type { LoadedMaterial } from '../../sessions/index.js';
import { materialTools, projectMaterialMessage } from './tools/materials.js';

import type { ModelDiagnostic } from '../../../infrastructure/model/client.js';

type Observer = {
  diagnostic(event: ModelDiagnostic): void;
  text(content: string, status: 'streaming' | 'complete' | 'partial'): void;
  tool(active: boolean): void;
  materials(materials: readonly LoadedMaterial[]): void;
};

export function createNarrativeAgent(bind: BindPiRequest) {
  return async (request: ContextModelRequest, apiKey: string, signal: AbortSignal,
    reader: MaterialReader, observer: Observer) => {
    const native = bind(request.model, request.messages, { apiKey, signal, maxTokens: request.maxTokens, thinkingEnabled: true, onDiagnostic: observer.diagnostic });
    const requests: ModelCallMetrics['requests'] = [];
    let meter: ReturnType<typeof startModelRequest> | undefined;
    let reason: NarrativeStopReason | undefined, closed = false, content = '';
    let estimatedTokens = request.estimatedInputTokens;
    const assertActive = () => { if (closed || signal.aborted) throw new AppError('RUN_STOPPED'); };
    try {
      await raceAbort(runAgentLoop([], { messages: native.messages, tools: materialTools(reader) }, {
        model: native.model, toolExecution: 'sequential', reasoning: native.reasoning,
        convertToLlm: transcript => transcript.flatMap(projectMaterialMessage),
        finishTurn: () => reason ? { action: 'end' } : undefined,
      }, event => {
        assertActive();
        if (event.type === 'message_end' && (event.message.role === 'assistant' || event.message.role === 'toolResult')) {
          for (const message of projectMaterialMessage(event.message)) {
            const body = typeof message.content === 'string' ? message.content : JSON.stringify(message.content);
            estimatedTokens += messageOverheadTokens + estimateTextTokens(body);
          }
        }
        if (event.type === 'message_update' && event.assistantMessageEvent.type === 'text_delta') {
          content += event.assistantMessageEvent.delta;
          if (content.trim()) { meter?.firstText(); observer.text(content, 'streaming'); }
        } else if (event.type === 'message_end' && event.message.role === 'assistant') {
          const message = event.message;
          emitModelDiagnostic({ apiKey, onDiagnostic: observer.diagnostic }, { type: 'response', source: message.stopReason === 'error' ? 'sdk_error' : 'sdk_message', data: message });
          const final = message.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('');
          if (message.stopReason === 'error') reason = failureReason(new AppError(native.errorCode(message)), true);
          else if (message.stopReason === 'aborted') reason = 'provider_aborted';
          else if (message.stopReason === 'length') reason = 'output_limit_reached';
          else if (message.stopReason === 'deferred') reason = 'output_incomplete';
          if (!reason && !final.trim() && !message.content.some(block => block.type === 'toolCall')) reason = 'model_output_invalid';
          const body = reason && content.startsWith(final) ? content : final;
          if (body.trim()) meter?.firstText();
          if (meter) requests.push(meter.finish(native.usage(message.usage)));
          meter = undefined;
          if (body.trim() || content.trim()) observer.text(body, reason ? 'partial' : 'complete');
          content = '';
        } else if (event.type === 'tool_execution_start' || event.type === 'tool_execution_end') {
          if (event.type === 'tool_execution_end' && event.toolName === 'read_materials' && !event.isError) {
            observer.materials(event.result.details);
          }
          observer.tool(event.type === 'tool_execution_start');
        }
      }, signal, (_model, context) => {
        assertActive();
        if (estimatedTokens >= request.inputBudget) throw new AppError('CONTEXT_BUDGET_EXCEEDED');
        meter = startModelRequest(request.model);
        return native.open(context);
      }), signal);
    } catch (error) {
      reason = signal.aborted ? cancellationReason(signal) : failureReason(error, !!meter);
    } finally {
      closed = true;
      if (meter) requests.push(meter.finish(null));
    }
    return { metrics: requests.length ? { requests } : null, stopReason: reason };
  };
}
export type NarrativeExecutor = ReturnType<typeof createNarrativeAgent>;
