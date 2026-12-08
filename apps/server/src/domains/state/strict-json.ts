import { STATE_MAX_DEPTH } from '@sillyrealms/sdk/state-validation';
import type { JsonValue } from '../../infrastructure/database/connection.js';

/** Validate JSON grammar, decoded duplicate keys and per-value depth without shared output quotas. */
export function parseStrictJson(text: string): JsonValue {
  let offset = 0;
  const numberToken = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
  const whitespace = () => {
    while (offset < text.length && /[ \t\r\n]/u.test(text[offset]!)) offset++;
  };
  const fail = (): never => { throw new SyntaxError('INVALID_JSON'); };
  const string = (): string => {
    const start = offset;
    if (text[offset++] !== '"') return fail();
    let escaped = false;
    while (offset < text.length) {
      const char = text[offset++]!;
      if (!escaped && char === '"') return JSON.parse(text.slice(start, offset)) as string;
      if (!escaped && char.charCodeAt(0) < 32) return fail();
      if (!escaped && char === '\\') escaped = true;
      else escaped = false;
    }
    return fail();
  };
  const value = (depth: number): JsonValue => {
    if (depth > STATE_MAX_DEPTH + 1) return fail();
    whitespace();
    if (text[offset] === '"') return string();
    if (text[offset] === '{') {
      offset++; whitespace();
      const result: Record<string, JsonValue> = Object.create(null);
      if (text[offset] === '}') { offset++; return result; }
      while (offset < text.length) {
        whitespace();
        const key = string();
        if (Object.hasOwn(result, key)) return fail();
        whitespace();
        if (text[offset++] !== ':') return fail();
        result[key] = value(depth + 1); whitespace();
        const separator = text[offset++];
        if (separator === '}') return result;
        if (separator !== ',') return fail();
      }
      return fail();
    }
    if (text[offset] === '[') {
      offset++; whitespace();
      const result: JsonValue[] = [];
      if (text[offset] === ']') { offset++; return result; }
      while (offset < text.length) {
        result.push(value(depth + 1)); whitespace();
        const separator = text[offset++];
        if (separator === ']') return result;
        if (separator !== ',') return fail();
      }
      return fail();
    }
    for (const [literal, result] of [['true', true], ['false', false], ['null', null]] as const) {
      if (text.startsWith(literal, offset)) { offset += literal.length; return result; }
    }
    numberToken.lastIndex = offset;
    if (numberToken.test(text)) {
      const parsed = Number(text.slice(offset, numberToken.lastIndex));
      offset = numberToken.lastIndex;
      if (Number.isFinite(parsed)) return parsed;
    }
    return fail();
  };
  const result = value(0);
  whitespace();
  if (offset !== text.length) return fail();
  return result;
}
