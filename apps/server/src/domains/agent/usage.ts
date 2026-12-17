import type { StreamFn } from '@earendil-works/pi-agent-core';
import { addUsage, type UsageReport, type RunUsage } from '../../shared/usage.js';
export { addUsage, decodeUsage, emptyUsage, type RunUsage } from '../../shared/usage.js';
import { hasInputUsageReport, normalizeUsage, providerErrorCode } from '../../domains/models/index.js';
import { TurnLog } from './turn-log.js';

export type LastContext = {
  provider: string;
  modelId: string;
  apiModelConfigId: string;
  contextWindowTokens: number;
  effectiveInputLimit: number;
  contextComposition: { systemBytes: number; summaryBytes: number; historyBytes: number };
  inputTokens: number | null;
  cacheReadTokens: number | null;
};
export type ExecutionStats = UsageReport & {
  started?: boolean;
  latest?: LastContext;
  progress?: (usage: RunUsage, adopt: boolean) => void;
  persistenceError?: unknown;
};

// A single accumulator spans summaries, retries and all tool continuations.
export function measuredStream(
  stream: StreamFn,
  stats: ExecutionStats,
  onStart?: () => LastContext,
  onOverflow?: () => void,
): StreamFn {
  return async (model, context, options) => {
    const latest = onStart?.();
    if (latest) stats.latest = latest;
    let reported = false;
    stats.started = true;
    const before = stats.usage;
    stats.usage = { ...before, complete: false };
    TurnLog.current()?.request(model, context.messages, options?.maxTokens);
    const events = await stream(model, context, {
      ...options,
      onProviderStreamEvent(raw, source) {
        reported ||= hasInputUsageReport(raw);
        if (providerErrorCode(raw) === 'PROVIDER_CONTEXT_WINDOW_EXCEEDED') onOverflow?.();
        return options?.onProviderStreamEvent?.(raw, source);
      },
    });
    void events
      .result()
      .then(
        (reply) => {
          const usage = normalizeUsage(reply.usage, reported);
          if (usage) {
            stats.usage = addUsage(before, { ...usage, complete: reply.stopReason !== 'aborted' });
            if (latest) {
              latest.inputTokens = usage.inputTokens;
              latest.cacheReadTokens = usage.cacheReadTokens;
            }
          }
          stats.progress?.(stats.usage, !!latest && ['stop', 'toolUse', 'length'].includes(reply.stopReason));
        },
        () => {},
      )
      .catch((error) => {
        stats.persistenceError = error;
      });
    return events;
  };
}
