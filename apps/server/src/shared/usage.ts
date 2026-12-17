import { z } from 'zod';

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
export function encodeUsage(value: RunUsage) {
  return JSON.stringify(usageSchema.parse(value));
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

export type UsageReport = {
  usage: RunUsage;
  maxOutputTokens?: number;
  budgetFailure?: {
    kind: 'fixed' | 'boundary' | 'summary';
    phase: 'initial' | 'continuation';
    excessTokens: number;
    estimatedInput: number;
    inputLimit: number;
    fixedTokens: number;
    nodes: { name: string; tokens: number }[];
  };
};
