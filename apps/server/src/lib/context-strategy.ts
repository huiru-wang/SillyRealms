import { z } from 'zod';

export const narrativeContextStrategySchema = z.object({
  strategy: z.enum(['rolling_summary', 'sliding_window']),
  maxContextTokens: z.number().int().min(2).max(Number.MAX_SAFE_INTEGER),
  maxOutputTokens: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  summaryPrompt: z.string(),
}).strict();
