import { AppError } from '../../../../platform/errors.js';
import type { ModelInfo, ModelMessage } from '../../../../infrastructure/model/client.js';
import type { NarrativeHistoryMessage } from '../history/index.js';
import { estimateInputTokens } from './estimate.js';
import { summaryBudget } from './budget.js';

export function summaryRequest(model: Pick<ModelInfo, 'contextWindow' | 'maxTokens'>, prompt: string, previousSummary: string, history: readonly NarrativeHistoryMessage[]) {
  const budget = summaryBudget(model);
  const messages: ModelMessage[] = [
    { role: 'system', content: prompt, timestamp: 0 },
    { role: 'user', content: JSON.stringify({ previousSummary, messages: history.map(item => ({
      role: item.role, content: item.text,
    })) }), timestamp: 0 },
  ];
  if (estimateInputTokens(messages) >= budget.inputBudget) throw new AppError('SUMMARY_CAPACITY_EXCEEDED');
  return { messages, maxTokens: budget.maxTokens };
}
