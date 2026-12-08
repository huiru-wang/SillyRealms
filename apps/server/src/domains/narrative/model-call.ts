import { NarrativeSplitter, splitNarrative } from '../plugins/index.js';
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
  publication: { events: EventHub; fields: RunEventFields; messageId: string; outputTags?: ReadonlySet<string> }) {
  const splitter = new NarrativeSplitter();
  const result = await collectModel(modelClient, selected, messages, options, {
    onDelta(delta) {
      if (delta.content !== undefined) {
        delta.content = splitter.push(delta.content);
        if (!delta.content) delete delta.content;
        if (!Object.keys(delta).length) return;
      }
      publication.events.publish(publication.fields.sessionId, { event: 'run.delta', data: {
        ...publication.fields, timestamp: Date.now(), messageId: publication.messageId,
        messages: [{ role: 'assistant', delta }],
      } });
    },
  });
  const stopReason = modelOutcome(result, options.signal);
  const raw = result.snapshot.content;
  const {content,matches} = splitNarrative(raw,stopReason ? new Set() : publication.outputTags ?? new Set());
  return { ...result, snapshot:{...result.snapshot,content}, raw,matches,stopReason, publishedDelta: result.receivedDelta };
}
