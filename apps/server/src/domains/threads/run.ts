import { narrativeStopReasonSchema } from '../../shared/turn-outcome.js';
import { z } from 'zod';
import { AppError } from '../../platform/errors.js';
import type { JsonObject } from '../../infrastructure/database/connection.js';
import { decodeUsage, type ExecutionStats } from '../../module/agent/usage.js';
export type { RunUsage } from '../../module/agent/usage.js';

export type Checkpoint = {
  window: {
    strategyKey: string;
    firstKeptEntryId?: string;
    retainedInputEntryId?: string;
    compactionId?: string;
    throughEntryId: string;
  };
  parts: (
    | { from: string; through: string }
    | { summary: string }
    | { role: 'user' | 'assistant' | 'system'; text: string }
  )[];
};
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
export type SummaryInput = {
  id: string;
  parentId: string;
  runId: string;
  text: string;
  previousSummaryEntryId?: string;
  coveredThroughEntryId: string;
  sourceHash: string;
};
export type CompactionInput = {
  id: string;
  parentId: string;
  runId: string;
  text: string;
  firstKeptEntryId: string;
  retainedInputEntryId?: string;
  tokensBefore: number;
};
const runStatus = z.enum(['running', 'stopping', 'completed', 'stopped']);
export function decodeRun(row: Record<string, unknown>) {
  try {
    return {
      id: String(row.id),
      seq: Number(row.seq),
      threadId: row.thread_id as string | null,
      agentId: String(row.agent_id),
      status: runStatus.parse(row.status),
      stopReason: narrativeStopReasonSchema.nullable().parse(row.stop_reason),
      createdAt: Number(row.created_at),
      finishedAt: row.finished_at === null ? null : Number(row.finished_at),
      usage: decodeUsage(row.usage),
      budgetFailure: row.budget_failure
        ? (JSON.parse(String(row.budget_failure)) as ExecutionStats['budgetFailure'])
        : undefined,
    };
  } catch {
    throw new AppError('INTERNAL_ERROR', 'Invalid stored run: ' + String(row.id));
  }
}
