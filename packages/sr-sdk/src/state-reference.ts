import { SelectorCursor } from '@sillyrealms/sdk/id-selector';
import { isSafeStateKey, type StateScope } from '@sillyrealms/sdk/state-validation';

export type StateReference = {
  type: 'state';
  scope: StateScope;
  ids: string[] | '*';
  multiple: boolean;
  parts: (string | number)[];
};

const fieldNames = new Set(['id', 'type', 'value', 'description', 'rules']);
const identifier = /^[\p{ID_Start}_$][\p{ID_Continue}_$]*/u;

/** Parse a bounded literal selector; quoted root IDs and nested property keys have separate semantics. */
export function parseStateReference(source: string): StateReference {
  const invalid = (): never => { throw new Error('无效状态路径：' + source); };
  const prefix = /^state\.(global|session|message)(?=\[)/u.exec(source);
  if (!prefix || source.length > 4096) return invalid();
  const cursor = new SelectorCursor(source.slice(prefix[0].length), invalid);
  const { ids, multiple } = cursor.selection(isSafeStateKey);
  const parts: (string | number)[] = [];
  while (cursor.rest.length) {
    if (cursor.consume('.')) {
      const key = identifier.exec(cursor.rest)?.[0];
      if (!key) return invalid();
      cursor.consume(key);
      parts.push(key);
    } else if (cursor.consume('[')) {
      const index = /^(?:0|[1-9]\d*)/u.exec(cursor.rest)?.[0];
      if (index !== undefined) {
        cursor.consume(index);
        if (!Number.isSafeInteger(Number(index))) return invalid();
        parts.push(Number(index));
      } else parts.push(cursor.stringKey());
      if (!cursor.consume(']')) return invalid();
    } else return invalid();
    if (parts.length > 33) return invalid();
  }
  if (parts.length && !fieldNames.has(String(parts[0]))) return invalid();
  if (parts.length > 1 && parts[0] !== 'value' && parts[0] !== 'rules') return invalid();
  if (parts[0] === 'rules' && (parts.length > 2 || typeof parts[1] === 'number')) return invalid();
  if (parts.some(p => typeof p === 'string' && ['constructor', '__proto__', 'prototype'].includes(p))) return invalid();
  return { type: 'state', scope: prefix[1] as StateScope, ids, multiple, parts };
}

/** Object keys and numeric array indices retain their distinct JSON meanings. */
export function readStatePath(value: unknown, parts: readonly (string | number)[]): unknown {
  for (const key of parts) {
    if (value === null || typeof value !== 'object' || Array.isArray(value) !== (typeof key === 'number')
        || !Object.hasOwn(value, key)) return undefined;
    value = (value as Record<string, unknown>)[key];
  }
  return value;
}
