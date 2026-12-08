import { AppError } from '../../../../platform/errors.js';
import type { ModelMessage } from '../../../../infrastructure/model/client.js';

export const messageOverheadTokens = 16;

/** Fixed local text estimate; this is neither measured usage nor automatic calibration. */
export function messageTokens(message: ModelMessage): number {
  let thirds = 0;
  for (const char of message.content) {
    thirds += char.codePointAt(0)! <= 127 ? 1
      : /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(char)
        ? 3 : Buffer.byteLength(char, 'utf8') * 3;
  }
  return messageOverheadTokens + Math.ceil(thirds / 3);
}

export function estimateInputTokens(messages: readonly ModelMessage[]): number {
  const tokens = messages.reduce((total, item) => total + messageTokens(item), 64);
  if (!Number.isSafeInteger(tokens)) throw new AppError('CONTEXT_BUDGET_EXCEEDED');
  return tokens;
}
