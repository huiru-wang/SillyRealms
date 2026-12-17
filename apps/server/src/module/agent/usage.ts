import type { StreamFn } from '@earendil-works/pi-agent-core';
import { z } from 'zod';
import { hasInputUsageReport, normalizeUsage, providerErrorCode } from '../../domains/models/index.js';
import { TurnLog } from './turn-log.js';

const tokens = z.number().int().nonnegative().safe();
const usageSchema = z
  .object({
    inputTokens: tokens,
    outputTokens: tokens,
    totalTokens: tokens,
    cacheReadTokens: tokens,
    cacheWriteTokens: tokens,
    complete: z.boolean(),
  })
  .strict();
export type RunUsage = z.infer<typeof usageSchema>;
export function emptyUsage(): RunUsage {
  return { inputTokens: 0, outputTokens: 0, totalTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, complete: true };
}
export function decodeUsage(raw: unknown) {
  return usageSchema.parse(JSON.parse(String(raw)));
}
export function addUsage(a: RunUsage, b: RunUsage): RunUsage {
  const sum = emptyUsage();
  for (const key of ['inputTokens', 'outputTokens', 'totalTokens', 'cacheReadTokens', 'cacheWriteTokens'] as const)
    sum[key] = a[key] + b[key];
  sum.complete = a.complete && b.complete;
  return usageSchema.parse(sum);
}
export type LastContext = {
  provider: string;
  modelId: string;
  apiModelConfigId: string;
  contextWindowTokens: number;
  effectiveInputLimit: number;
  baseline?: { throughEntryId: string; digest: string };
  contextComposition: { systemBytes: number; summaryBytes: number; historyBytes: number };
  inputTokens: number | null;
  cacheReadTokens: number | null;
};
export type ExecutionStats = {
  usage: RunUsage;
  started?: boolean;
  latest?: LastContext;
  budgetFailure?: {
    kind: 'fixed' | 'boundary' | 'summary';
    estimatedInput: number;
    inputLimit: number;
    fixedTokens: number;
    nodes: { name: string; tokens: number }[];
  };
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
            stats.usage = addUsage(before, { ...usage, complete: true });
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
