export type ContextReference = {
  type: 'context';
  role?: 'user' | 'assistant';
  recentIndex?: number;
  field?: 'role' | 'content';
};

export function parseContextReference(source: string): ContextReference {
  const match = /^context\.messages(?:\.(assistant|user))?(?:\[(0|[1-9]\d*)\](?:\.(role|content))?)?$/u.exec(source);
  if (!match || source.length > 4096 || (match[2] !== undefined && !Number.isSafeInteger(Number(match[2]))))
    throw new Error('上下文路径无效：' + source + '。示例：context.messages.assistant[0].content');
  return { type: 'context', role: match[1] as ContextReference['role'],
    recentIndex: match[2] === undefined ? undefined : Number(match[2]), field: match[3] as ContextReference['field'] };
}
