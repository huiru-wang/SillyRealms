import { isDeepStrictEqual } from 'node:util';
import {
  StateValidationError, statePathParts, validateStateDefinition, validateStateJson,
  validateStateValue, type StateScope,
} from '@sillyrealms/sdk/state-validation';
import type { JsonObject, JsonValue } from '../../infrastructure/database/connection.js';
import type { PreparedStatePatch, StateUpdate } from './types.js';

const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);

export function parseStatePath(path: string, scope: StateScope) {
  if (typeof path !== 'string') throw new StateValidationError('INVALID_STATE_PATH', scope);
  const parts = statePathParts(path);
  if (!parts) {
    throw new StateValidationError('INVALID_STATE_PATH', scope, path);
  }
  return parts;
}

export function readSnapshotPath(value: JsonValue, parts: readonly (string | number)[],
  invalidContainer: () => never): JsonValue | undefined {
  for (const part of parts) {
    if (value === null || typeof value !== 'object') return undefined;
    if (Array.isArray(value) !== (typeof part === 'number')) invalidContainer();
    if (!Object.hasOwn(value, part)) return undefined;
    value = (value as JsonObject)[part]!;
  }
  return value;
}

/** Read only the selected definition; unrelated roots never gate a field write. */
function definitionFor(state: JsonValue | null, scope: StateScope, root: string): unknown {
  if (state === null) return undefined;
  if (!isObject(state)) {
    throw new StateValidationError('INVALID_STATE', scope, 'state');
  }
  const definitions = state[scope];
  if (definitions === undefined) return undefined;
  if (!Array.isArray(definitions)) throw new StateValidationError('INVALID_STATE', scope, scope);
  return definitions.find(item => isObject(item) && item.id === root);
}

/** Prepare one replacement without creating paths or validating other state roots. */
export function prepareStatePatch(
  snapshot: JsonObject, state: JsonValue | null, scope: StateScope, update: StateUpdate,
  options: { requireExisting?: boolean } = {},
): PreparedStatePatch<JsonObject> {
  const [root, ...nested] = parseStatePath(update.path, scope);
  const unchanged = { snapshot, changed: false };
  const missing = (): PreparedStatePatch<JsonObject> => {
    if (options.requireExisting) throw new StateValidationError('STATE_NOT_FOUND', scope, update.path);
    return unchanged;
  };
  if (!Object.hasOwn(snapshot, root)) return missing();

  const current = readSnapshotPath(snapshot[root]!, nested, () => {
    throw new StateValidationError('INVALID_STATE_PATH', scope, update.path);
  });
  if (current === undefined) return missing();

  const definition = definitionFor(state, scope, root);
  if (definition === undefined) return missing();
  validateStateDefinition(root, definition, scope, 'stored');
  validateStateJson(update.value, 0, scope, update.path);
  let replacement: JsonValue;
  if (nested.length === 0) {
    replacement = structuredClone(update.value);
  } else {
    if (definition.type !== 'json') throw new StateValidationError('INVALID_STATE_PATH', scope, update.path);
    replacement = structuredClone(snapshot[root]!);
    let target = replacement as JsonObject;
    for (const part of nested.slice(0, -1)) target = target[part] as JsonObject;
    target[nested[nested.length - 1]!] = structuredClone(update.value);
  }
  validateStateValue(definition, replacement, root, scope);
  if (isDeepStrictEqual(current, update.value)) return unchanged;
  return { snapshot: { ...snapshot, [root]: replacement }, changed: true };
}
