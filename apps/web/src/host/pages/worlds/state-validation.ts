/** World card state definitions displayed in the library. */
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export const stateScopes = ['global', 'session', 'run'] as const;
export type StateScope = typeof stateScopes[number];
export type StateDefinition = {
  type: 'string' | 'number' | 'boolean' | 'json';
  id: string;
  value: Json;
  description: string;
  rules?: Record<string, string>;
  min?: number;
  max?: number;
};
export type StateSchema = Partial<Record<StateScope, StateDefinition[]>>;
export type StateValidationCode =
  | 'INVALID_STATE' | 'INVALID_STATE_KEY' | 'INVALID_STATE_TYPE'
  | 'STATE_VALUE_REQUIRED' | 'INVALID_STATE_RANGE' | 'INVALID_STATE_VALUE'
  | 'STATE_OUT_OF_RANGE' | 'STATE_VALUE_TOO_LARGE' | 'STATE_VALUE_TOO_DEEP'
  | 'STATE_SCHEMA_MISMATCH' | 'INVALID_STATE_PATH' | 'STATE_NOT_FOUND'
  | 'STATE_RULE_MISSING' | 'INVALID_STATE_RULE_PATH';
export type StateDiagnostic = {
  code: StateValidationCode;
  scope: StateScope;
  path: string;
  rulePath?: string;
};

export class StateValidationError extends Error {
  readonly code: StateValidationCode;
  readonly scope: StateScope;
  readonly path: string;
  readonly rulePath: string|undefined;
  readonly details: StateDiagnostic;

  constructor(code: StateValidationCode, scope: StateScope = 'session', path = '', rulePath?: string) {
    super(code + ': ' + scope + (path ? '.' + path : ''));
    this.name = 'StateValidationError';
    this.code = code;
    this.scope = scope;
    this.path = path;
    this.rulePath = rulePath;
    this.details = { code, scope, path, ...(rulePath === undefined ? {} : { rulePath }) };
  }
}

export const STATE_MAX_BYTES = 1024 * 1024;
export const STATE_MAX_DEPTH = 32;
const unsafeKeys = new Set(['__proto__', 'prototype', 'constructor']);
const encoder = new TextEncoder();

export function isSafeStateKey(key: string): boolean {
  return key.trim().length > 0 && !key.includes('.') && !key.includes('[') && !key.includes(']') && !unsafeKeys.has(key);
}

export function statePathParts(path: unknown): [string, ...(string | number)[]] | null {
  if (typeof path !== 'string') return null;
  const root = /^[^.[\]]+/u.exec(path)?.[0];
  if (!root || !isSafeStateKey(root)) return null;
  const parts: [string, ...(string | number)[]] = [root];
  const segment = /\.([^.[\]]+)|\[(0|[1-9]\d*)\]/yu;
  segment.lastIndex = root.length;
  while (segment.lastIndex < path.length) {
    const match = segment.exec(path);
    if (!match || parts.length >= STATE_MAX_DEPTH) return null;
    const key = match[1];
    if (key !== undefined) {
      if (!isSafeStateKey(key)) return null;
      parts.push(key);
    } else {
      const index = Number(match[2]);
      if (!Number.isSafeInteger(index)) return null;
      parts.push(index);
    }
  }
  return parts;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}

function fail(code: StateValidationCode, scope: StateScope, path: string, rulePath?: string): never {
  throw new StateValidationError(code, scope, path, rulePath);
}

function strictKeys(value: Record<string, unknown>, allowed: readonly string[], scope: StateScope, path: string): void {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) fail('INVALID_STATE', scope, path ? path + '.' + key : key);
  }
}

function checkSize(value: unknown, scope: StateScope, path: string): void {
  if (encoder.encode(JSON.stringify(value)).byteLength > STATE_MAX_BYTES) fail('STATE_VALUE_TOO_LARGE', scope, path);
}

function checkJson(value: unknown, depth: number, scope: StateScope, path: string): asserts value is Json {
  if (depth > STATE_MAX_DEPTH) fail('STATE_VALUE_TOO_DEEP', scope, path);
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number' && Number.isFinite(value)) return;
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index++) checkJson(value[index], depth + 1, scope, path + '[' + index + ']');
    return;
  }
  if (isRecord(value)) {
    if (Object.getOwnPropertySymbols(value).length) fail('INVALID_STATE_VALUE', scope, path);
    for (const [key, child] of Object.entries(value)) {
      const childPath = path ? path + '.' + key : key;
      if (!isSafeStateKey(key)) fail('INVALID_STATE_KEY', scope, childPath);
      checkJson(child, depth + 1, scope, childPath);
    }
    return;
  }
  fail('INVALID_STATE_VALUE', scope, path);
}

/** Root depth is zero; each object property or array element adds one level. */
export function validateStateJson(value: unknown, depth = 0, scope: StateScope = 'session', path = ''): asserts value is Json {
  checkJson(value, depth, scope, path);
}

function checkRulePath(root: string, path: string, scope: StateScope): void {
  let offset = 0;
  const segment = (): string => {
    const start = offset;
    while (offset < path.length && !'.[]'.includes(path[offset]!)) offset++;
    const name = path.slice(start, offset);
    if (!isSafeStateKey(name)) fail('INVALID_STATE_RULE_PATH', scope, root + '.rules.' + path, path);
    return name;
  };
  if (segment() !== root) fail('INVALID_STATE_RULE_PATH', scope, root + '.rules.' + path, path);
  while (offset < path.length) {
    if (path.startsWith('[]', offset)) offset += 2;
    else if (path[offset] === '.') { offset++; segment(); }
    else fail('INVALID_STATE_RULE_PATH', scope, root + '.rules.' + path, path);
  }
}

function checkRules(root: string, rules: unknown, scope: StateScope): asserts rules is Record<string, string> {
  if (!isRecord(rules)) fail('INVALID_STATE', scope, root + '.rules');
  for (const [path, text] of Object.entries(rules)) {
    checkRulePath(root, path, scope);
    if (typeof text !== 'string') fail('INVALID_STATE', scope, root + '.rules.' + path);
    if (!text.trim()) fail('STATE_RULE_MISSING', scope, path, path);
  }
}

/** Validate the complete root after every replacement, never just the submitted leaf. */
export function validateStateValue(definition: StateDefinition, value: unknown, root: string, scope: StateScope = 'session'): asserts value is Json {
  if (!isSafeStateKey(root)) fail('INVALID_STATE_KEY', scope, root);
  checkJson(value, 0, scope, root);
  if (!['string', 'number', 'boolean', 'json'].includes(definition.type)) fail('INVALID_STATE_TYPE', scope, root);
  if (definition.type !== 'json' && typeof value !== definition.type) fail('INVALID_STATE_VALUE', scope, root);
  if (definition.type === 'number' && typeof value === 'number') {
    if ((definition.min !== undefined && value < definition.min) || (definition.max !== undefined && value > definition.max))
      fail('STATE_OUT_OF_RANGE', scope, root);
  }
  checkSize(value, scope, root);
}

export function validateStateDefinition(root: string, definition: unknown, scope: StateScope = 'session',
  source: 'author' | 'stored' = 'author'): asserts definition is StateDefinition {
  if (!isSafeStateKey(root)) fail('INVALID_STATE_KEY', scope, root);
  if (!isRecord(definition) || definition.id !== root) fail('INVALID_STATE', scope, root);
  strictKeys(definition, ['id', 'type', 'value', 'description', 'rules', 'min', 'max'], scope, root);
  if (!['string', 'number', 'boolean', 'json'].includes(definition.type as string)) fail('INVALID_STATE_TYPE', scope, root + '.type');
  if (!Object.hasOwn(definition, 'value')) fail('STATE_VALUE_REQUIRED', scope, root);
  if (typeof definition.description !== 'string' || !definition.description.trim()) fail('INVALID_STATE', scope, root + '.description');
  if (source === 'author' && Object.hasOwn(definition, 'rules')) checkRules(root, definition.rules, scope);
  for (const key of ['min', 'max'] as const) {
    const bound = definition[key];
    if (bound !== undefined && (definition.type !== 'number' || typeof bound !== 'number' || !Number.isFinite(bound)))
      fail('INVALID_STATE_RANGE', scope, root + '.' + key);
  }
  if (typeof definition.min === 'number' && typeof definition.max === 'number' && definition.min > definition.max)
    fail('INVALID_STATE_RANGE', scope, root);
  validateStateValue(definition as StateDefinition, definition.value, root, scope);
  checkSize(definition, scope, root);
}

export function validateStateSchema(value: unknown, source: 'author' | 'stored' = 'author'): asserts value is StateSchema {
  if (!isRecord(value)) fail('INVALID_STATE', 'session', 'state');
  strictKeys(value, stateScopes, 'session', 'state');
  for (const scope of stateScopes) {
    if (!Object.hasOwn(value, scope)) continue;
    const definitions = value[scope];
    if (!Array.isArray(definitions)) fail('INVALID_STATE', scope, scope);
    const seen = new Set<string>();
    for (const [index, definition] of definitions.entries()) {
      if (!isRecord(definition) || typeof definition.id !== 'string' || !isSafeStateKey(definition.id))
        fail('INVALID_STATE_KEY', scope, scope + '[' + index + '].id');
      if (seen.has(definition.id)) fail('STATE_SCHEMA_MISMATCH', scope, scope + '[' + index + '].id: ' + definition.id);
      seen.add(definition.id);
      validateStateDefinition(definition.id, definition, scope, source);
    }
  }
  checkSize(value, 'session', 'state');
}
