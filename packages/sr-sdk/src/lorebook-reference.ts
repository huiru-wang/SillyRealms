import { SelectorCursor, type IdSelection } from '@sillyrealms/sdk/id-selector';

export type LorebookReference = { type: 'lorebook'; entries: IdSelection; field?: 'id' | 'title' | 'content' };

export function parseLorebookReference(source: string): LorebookReference {
  const invalid = (): never => { throw new Error("世界书路径无效：" + source + "。示例：lorebook.entries['ferry'].content"); };
  const cursor = new SelectorCursor(source, invalid);
  if (source.length > 4096 || !cursor.consume('lorebook.entries')) return invalid();
  const entries = cursor.rest ? cursor.selection(id => !!id && id === id.trim()) : { ids: '*' as const, multiple: true };
  if (!cursor.rest) return { type: 'lorebook', entries };
  if (!cursor.consume('.') || !['id', 'title', 'content'].includes(cursor.rest)) return invalid();
  return { type: 'lorebook', entries, field: cursor.rest as LorebookReference['field'] };
}
