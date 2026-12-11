import type { ModelCallMetrics } from '../../infrastructure/model/collect.js';
import { modelOutcome } from '../../shared/turn-outcome.js';
import { createPiTurn } from './pi/run.js';
import type { NarrativeExecutor } from './types.js';

/** This first narrative agent finishes after one tool-free turn. Each provider call owns its receipt. */
export function createNarrativeAgent(bindRequest: Parameters<typeof createPiTurn>[0]): NarrativeExecutor {
  const runTurn = createPiTurn(bindRequest);
  return async (model, messages, options, onDelta) => {
    const requests: ModelCallMetrics['requests'] = [];
    let receivedDelta = false;
    const final = await runTurn(model, messages, options, delta => {
      receivedDelta = true;
      onDelta(delta);
    }, receipt => requests.push(receipt));
    const attempted = requests.length > 0;
    const finishReason = final.type === 'done' ? final.finishReason : undefined;
    const stopReason = modelOutcome({ snapshot: final.snapshot, finishReason, attempted,
      stopReason: final.type === 'error' ? final.stopReason : undefined, failed: false, error: undefined }, options.signal);
    return { snapshot: final.snapshot, finishReason, stopReason, attempted, metrics: attempted ? { requests } : null,
      receivedDelta, receivedTerminal: !options.signal.aborted };
  };
}
