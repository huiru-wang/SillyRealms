import { modelOutcome } from '../../shared/turn-outcome.js';
import type { NarrativeExecutor } from '../agent/index.js';
import { collectModel } from '../../infrastructure/model/collect.js';
export { cancellationReason, failureReason } from '../../shared/turn-outcome.js';
import { AppError } from '../../platform/errors.js';
import type { ModelClient, ModelSnapshot } from '../../infrastructure/model/client.js';

export { copySnapshot, raceAbort as whileRunning } from '../../infrastructure/model/collect.js';

export function assertRunning(signal: AbortSignal): void {
  if (signal.aborted) throw new AppError('RUN_STOPPED');
}

export function hasPublicOutput(snapshot: ModelSnapshot): boolean {
  return Boolean(snapshot.content.trim() || snapshot.reasoning_content.trim() || snapshot.tool_calls.length);
}

export function createModelExecutor(client: Pick<ModelClient, 'stream'>): NarrativeExecutor {
  return async (model, messages, options, onDelta) => {
    const result = await collectModel(client, model, messages, options, { onDelta });
    return { ...result, stopReason: modelOutcome(result, options.signal) };
  };
}
