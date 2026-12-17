import { raceAbort } from '../../platform/race-abort.js';
import { AppError } from '../../platform/errors.js';
import { encodeJson, type JsonObject } from '../../platform/json.js';

export type ExecutionScope = Readonly<{ sessionId?: string; pluginId?: string; signal?: AbortSignal }>;
export interface ContextProvider {
  id: string;
  variables?: readonly string[];
  resolve(scope: ExecutionScope): Promise<Readonly<JsonObject>> | Readonly<JsonObject>;
}

export function register<T>(registry: Map<string, T>, id: string, entry: T) {
  if (!id.trim() || registry.has(id)) throw new AppError('INVALID_REQUEST', 'Duplicate or empty ID: ' + id);
  registry.set(id, entry);
  return () => {
    if (registry.get(id) === entry) registry.delete(id);
  };
}

export async function resolveProviders(
  selected: readonly string[],
  registry: ReadonlyMap<string, ContextProvider>,
  scope: ExecutionScope,
  local: readonly ContextProvider[],
) {
  const available = new Map(registry);
  for (const provider of local) register(available, provider.id, provider);
  const result: JsonObject = Object.create(null);
  const execution = Object.freeze({ ...scope });
  const providers = selected.map((id) => {
    const provider = available.get(id);
    if (!provider) throw new AppError('INVALID_REQUEST', 'Unavailable provider: ' + id);
    return provider;
  });
  for (const provider of providers) {
    scope.signal?.throwIfAborted();
    const work = Promise.resolve(provider.resolve(execution));
    const resolved = await (scope.signal ? raceAbort(work, scope.signal) : work);
    const values: JsonObject = JSON.parse(encodeJson(resolved, 'object'));
    for (const [key, value] of Object.entries(values)) {
      if (
        !/^[a-zA-Z][a-zA-Z0-9_]*$/.test(key) ||
        key in globalThis ||
        ['yaml', 'escapeFn', 'constructor', 'prototype'].includes(key) ||
        Object.hasOwn(result, key)
      )
        throw new AppError('INVALID_REQUEST', 'Reserved or duplicate template variable: ' + key);
      result[key] = value;
    }
  }
  return result;
}
