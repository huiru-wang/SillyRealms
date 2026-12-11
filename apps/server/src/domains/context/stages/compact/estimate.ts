import { estimateTextTokens, messageOverheadTokens } from '../../../../infrastructure/model/token-estimate.js';
import { AppError } from '../../../../platform/errors.js';
import type { ModelMessage } from '../../../../infrastructure/model/client.js';

export { messageOverheadTokens } from '../../../../infrastructure/model/token-estimate.js';

/** Fixed local text estimate; this is neither measured usage nor automatic calibration. */
export function messageTokens(message: ModelMessage): number {
  return messageOverheadTokens + estimateTextTokens(message.content);
}

export function estimateInputTokens(messages: readonly ModelMessage[]): number {
  const tokens = messages.reduce((total, item) => total + messageTokens(item), 64);
  if (!Number.isSafeInteger(tokens)) throw new AppError('CONTEXT_BUDGET_EXCEEDED');
  return tokens;
}
