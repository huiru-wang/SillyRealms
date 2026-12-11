import { runAgentLoop } from '@earendil-works/pi-agent-core';
import type { BindPiRequest } from '../../../infrastructure/model/adapters/pi/binding.js';
import type { ModelDelta, ModelInfo, ModelMessage, ModelOptions } from '../../../infrastructure/model/client.js';
import { raceAbort, startModelRequest, type ModelCallMetrics } from '../../../infrastructure/model/collect.js';
import { AppError } from '../../../platform/errors.js';

/** Pi owns the transcript for this attempt. Only new assistant output reaches the observer. */
export function createPiTurn(bindRequest: BindPiRequest) {
  return async (model: ModelInfo, messages: readonly ModelMessage[], options: ModelOptions,
    onDelta: (delta: ModelDelta) => void, record: (receipt: ModelCallMetrics['requests'][number]) => void) => {
    const { signal } = options;
    signal.throwIfAborted();
    const { request, open } = bindRequest(model, messages, options);
    let meter: ReturnType<typeof startModelRequest> | undefined;
    let closed = false;
    const checkActive = () => {
      if (closed || signal.aborted) throw new AppError('RUN_STOPPED');
    };
    try {
      const generated = await raceAbort(runAgentLoop([], { messages: request.context.messages, tools: [] }, {
        model: request.model, reasoning: request.streamOptions.reasoning,
        convertToLlm: transcript => [...transcript],
        finishTurn: () => ({ action: 'end' }),
      }, event => {
        checkActive();
        if (event.type === 'message_update') {
          const update = request.accept(event.assistantMessageEvent);
          if (update?.type === 'delta') {
            if (update.delta.content) meter?.firstText();
            onDelta(update.delta);
          }
        }
      }, signal, (_model, context) => {
        checkActive();
        meter = startModelRequest(model);
        return open(context);
      }), signal);
      checkActive();
      const message = generated[0];
      if (message?.role !== 'assistant') throw new AppError('MODEL_OUTPUT_INCOMPLETE');
      const reason = message.stopReason;
      const final = request.finish(message, reason === 'error' || reason === 'aborted' ? reason : undefined);
      if (final.snapshot.content) meter?.firstText();
      if (meter) record(meter.finish(final.usage));
      return final;
    } catch (error) {
      const final = request.failure(error, Boolean(meter));
      if (meter) record(meter.finish(final.usage));
      return final;
    } finally {
      closed = true;
      request.close();
    }
  };
}
