import { narrativeStopReasonSchema } from '../../shared/turn-outcome.js';
import { z } from 'zod';
import { AppError } from '../../platform/errors.js';
import type { JsonObject } from '../../infrastructure/database/connection.js';
import { decodeUsage, type UsageReport } from '../../shared/usage.js';
export type { RunUsage } from '../../shared/usage.js';

const tokens = z.number().int().nonnegative();
export const checkpointSchema = z.strictObject({
  compactionId: z.string().nullable(),
  throughEntryId: z.string().nullable(),
  diagnostics: z.strictObject({
    inputTokens: tokens.nullable(),
    maxContextTokens: tokens,
    maxOutputTokens: tokens,
    budgetFailure: z
      .strictObject({
        kind: z.enum(['fixed', 'boundary', 'summary']),
        phase: z.enum(['initial', 'continuation']),
        excessTokens: tokens,
        estimatedInput: tokens,
        inputLimit: tokens,
        fixedTokens: tokens,
        nodes: z.array(z.strictObject({ name: z.string(), tokens })),
      })
      .nullable(),
  }),
});
export type Checkpoint = z.infer<typeof checkpointSchema>;
export const runOptionsSchema = z
  .object({
    limit: z.number().int().min(1).max(5).optional(),
    beforeSeq: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
  })
  .strict();
export type RunOptions = z.infer<typeof runOptionsSchema>;
export type MessageInput = {
  id: string;
  parentId: string | null;
  timestamp: number;
  payload: JsonObject;
};
export type CompactionInput = {
  id: string;
  parentId: string;
  runId: string;
  text: string;
  firstKeptEntryId: string | null;
  coveredThroughEntryId: string;
  retainedInputEntryId?: string;
  tokensBefore: number;
};
const runStatus = z.enum(['running', 'stopping', 'completed', 'stopped']);
export function decodeRun(row: Record<string, unknown>) {
  try {
    return {
      id: String(row.id),
      seq: Number(row.seq),
      threadId: String(row.thread_id),
      agentId: String(row.agent_id),
      status: runStatus.parse(row.status),
      stopReason: narrativeStopReasonSchema.nullable().parse(row.stop_reason),
      createdAt: Number(row.created_at),
      finishedAt: row.finished_at === null ? null : Number(row.finished_at),
      usage: decodeUsage(row.usage),
      budgetFailure: row.budget_failure
        ? (JSON.parse(String(row.budget_failure)) as UsageReport['budgetFailure'])
        : undefined,
    };
  } catch {
    throw new AppError('INTERNAL_ERROR', 'Invalid stored run: ' + String(row.id));
  }
}
