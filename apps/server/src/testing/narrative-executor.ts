import { collectModel } from '../infrastructure/model/collect.js';
import type { ModelClient } from '../infrastructure/model/client.js';
import type { NarrativeDependencies } from '../domains/narrative/index.js';
import { cancellationReason, failureReason, type NarrativeStopReason } from '../shared/turn-outcome.js';
import type { ModelFinishReason, ModelStopReason } from '../shared/model-result.js';

/** Drives the orchestration tests with their scripted single-response streams. */
export function scriptedExecutor(stream: ModelClient['stream']): NarrativeDependencies['executeAgent'] {
  return async (request, apiKey, signal, _search, observer) => {
    let text = '';
    const result = await collectModel({ stream }, request.model, request.messages,
      { apiKey, signal, maxTokens: request.maxTokens, thinkingEnabled: true, onDiagnostic: observer.diagnostic }, {
        onDelta(delta) {
          text += delta.content ?? '';
          if (delta.content && text.trim()) observer.text(text, 'streaming');
        },
      });
    const stopReason = modelOutcome(result, signal);
    if (!signal.aborted && result.snapshot.content.trim()) observer.text(result.snapshot.content, stopReason ? 'partial' : 'complete');
    return { stopReason, metrics: result.metrics };
  };
}

function modelFailureReason(reason: ModelStopReason): NarrativeStopReason {
  switch (reason) {
    case 'aborted': return 'provider_aborted';
    case 'provider_error': return 'provider_error';
    case 'context_window_exceeded': return 'provider_context_window_exceeded';
    case 'invalid_output': return 'model_output_invalid';
    case 'incomplete_output': return 'output_incomplete';
  }
}

type ModelResult = {
  attempted: boolean;
  failed: boolean;
  error: unknown;
  stopReason?: ModelStopReason;
  finishReason?: ModelFinishReason;
  snapshot: { content: string; tool_calls: readonly unknown[] };
};

function modelOutcome(result: ModelResult, signal: AbortSignal) {
  let stopReason: NarrativeStopReason | undefined;
  if (signal.aborted) stopReason = cancellationReason(signal);
  else if (result.failed) stopReason = failureReason(result.error, result.attempted);
  else if (result.stopReason) stopReason = modelFailureReason(result.stopReason);
  else if (result.finishReason === 'length') stopReason = 'output_limit_reached';
  else if (result.finishReason !== 'stop') stopReason = 'output_incomplete';
  else if (!result.snapshot.content.trim()) stopReason = 'model_output_invalid';
  return stopReason;
}
