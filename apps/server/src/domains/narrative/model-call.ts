import { modelOutcome } from '../../shared/turn-outcome.js';
export { cancellationReason, failureReason } from '../../shared/turn-outcome.js';
import { AppError } from '../../platform/errors.js';
import { collectModel } from '../../infrastructure/model/collect.js';
import type { ModelClient, ModelInfo, ModelMessage, ModelOptions, ModelSnapshot } from '../../infrastructure/model/client.js';
import type { EventHub } from '../../infrastructure/events/event-hub.js';
import type { RunEventFields } from './events.js';

export { copySnapshot, raceAbort as whileRunning } from '../../infrastructure/model/collect.js';

export function assertRunning(signal: AbortSignal): void {
  if (signal.aborted) throw new AppError('RUN_STOPPED');
}

export function hasPublicOutput(snapshot: ModelSnapshot): boolean {
  return Boolean(snapshot.content.trim() || snapshot.reasoning_content.trim() || snapshot.tool_calls.length);
}

/** Narrative owns SSE publication and run failure semantics. */
export async function callModel(modelClient: Pick<ModelClient, 'stream'>, selected: ModelInfo,
  messages: readonly ModelMessage[], options: ModelOptions,
  publication: { events: EventHub; fields: RunEventFields; messageId: string }) {
  const result = await collectModel(modelClient, selected, messages, options, {
    onDelta(delta) {
      publication.events.publish(publication.fields.sessionId, { event: 'run.delta', data: {
        ...publication.fields, timestamp: Date.now(), messageId: publication.messageId,
        messages: [{ role: 'assistant', delta }],
      } });
    },
  });
  return { ...result, stopReason: modelOutcome(result, options.signal) };
}
