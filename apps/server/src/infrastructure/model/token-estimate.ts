export const messageOverheadTokens = 16;

/** Local text estimate shared by prompt compaction and native tool turns. */
export function estimateTextTokens(text: string): number {
  let thirds = 0;
  for (const char of text) {
    thirds += char.codePointAt(0)! <= 127 ? 1
      : /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(char)
        ? 3 : Buffer.byteLength(char, 'utf8') * 3;
  }
  return Math.ceil(thirds / 3);
}
