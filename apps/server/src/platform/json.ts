import { AppError } from './errors.js';

export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };
export type JsonObject = { [key: string]: JsonValue };

/** Serialize a validated data snapshot, never getters or a caller's toJSON hook. */
export function encodeJson(value: unknown, kind?: 'object' | 'array', options: { omitUndefinedProperties?: boolean } = {}): string {
  const ancestors = new Set<object>();
  const snapshot = (item: unknown): JsonValue => {
    if (item === null || typeof item === 'string' || typeof item === 'boolean') return item;
    if (typeof item === 'number' && Number.isFinite(item)) return item;
    if (typeof item !== 'object' || item === null) throw new AppError('INVALID_JSON_VALUE');
    if (ancestors.has(item)) throw new AppError('CYCLIC_JSON_VALUE');
    const array = Array.isArray(item), prototype = Object.getPrototypeOf(item);
    if (prototype !== null && prototype !== (array ? Array.prototype : Object.prototype))
      throw new AppError('INVALID_JSON_OBJECT');

    const descriptors = Object.getOwnPropertyDescriptors(item);
    if (Object.getOwnPropertySymbols(descriptors).length) throw new AppError('INVALID_JSON_KEY');
    ancestors.add(item);
    try {
      if (array) {
        const length = descriptors.length!.value as number;
        if (Object.keys(descriptors).length !== length + 1) throw new AppError('INVALID_JSON_ARRAY');
        const copy: JsonValue[] = [];
        Object.setPrototypeOf(copy, null);
        for (let index = 0; index < length; index++) {
          const descriptor = descriptors[String(index)];
          if (!descriptor) throw new AppError('INVALID_JSON_ARRAY');
          if (!descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) throw new AppError('INVALID_JSON_PROPERTY');
          copy[index] = snapshot(descriptor.value);
        }
        return copy;
      }

      const copy: JsonObject = Object.create(null);
      for (const [key, descriptor] of Object.entries(descriptors)) {
        if (!descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) throw new AppError('INVALID_JSON_PROPERTY');
        if (options.omitUndefinedProperties && descriptor.value === undefined) continue;
        copy[key] = snapshot(descriptor.value);
      }
      return copy;
    } finally {
      ancestors.delete(item);
    }
  };
  if (kind === 'array' && !Array.isArray(value)) throw new AppError('JSON_ARRAY_REQUIRED');
  if (kind === 'object' && (value === null || typeof value !== 'object' || Array.isArray(value))) {
    throw new AppError('JSON_OBJECT_REQUIRED');
  }
  return JSON.stringify(snapshot(value));
}
