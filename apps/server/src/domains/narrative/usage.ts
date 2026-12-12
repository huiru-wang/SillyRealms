import { randomUUID } from 'node:crypto';
import type { StreamFn } from '@earendil-works/pi-agent-core';
import { hasInputUsageReport, normalizeUsage, providerErrorCode } from '../models/index.js';
import type { RequestMetrics } from '../sessions/index.js';
import { TurnLog } from './turn-log.js';

export function measuredStream(stream: StreamFn, metrics: RequestMetrics, onStart?: () => void,
  onOverflow?: () => void): StreamFn {
  return async (model, context, options) => {
    let reported = false;
    const started = Date.now();
    const request: RequestMetrics['requests'][number] = {
      requestId: randomUUID(), provider: model.provider, modelId: model.id, usage: null,
    };
    metrics.requests.push(request);
    onStart?.();
    TurnLog.current()?.request(model, context.messages, options?.maxTokens);
    const events = await stream(model, context, { ...options, onProviderStreamEvent(raw, source) {
      reported ||= hasInputUsageReport(raw);
      if (providerErrorCode(raw) === 'PROVIDER_CONTEXT_WINDOW_EXCEEDED') onOverflow?.();
      return options?.onProviderStreamEvent?.(raw, source);
    } });
    void events.result().then(reply => {
      request.usage = normalizeUsage(reply.usage, reported);
      request.durationMs = Math.max(0, Date.now() - started);
    }, () => {});
    return events;
  };
}
