import { raceAbort } from '../../platform/race-abort.js';
import { AppError } from '../../platform/errors.js';
import { encodeJson, type JsonObject } from '../../platform/json.js';
import { register } from '../../platform/register.js';

export type ContextScope = Readonly<{ sessionId?: string; threadId?: string; signal: AbortSignal }>;
export interface ContextProvider {
  readonly id: string;
  readonly variables?: readonly string[];
  resolve(scope: ContextScope): Promise<Readonly<JsonObject>> | Readonly<JsonObject>;
}

export class ProviderRegistry {
  readonly #sources = new Map<string, { provider: ContextProvider; available: (scope: ContextScope) => boolean }>();

  registerProvider(provider: ContextProvider, available: (scope: ContextScope) => boolean = () => true) {
    return register(this.#sources, provider.id, { provider, available });
  }

  get variables() {
    return [...this.#sources.values()].flatMap(({ provider }) => provider.variables ?? []);
  }

  async resolve({ sessionId, threadId, signal }: ContextScope, local: readonly ContextProvider[] = []) {
    signal.throwIfAborted();
    const result: JsonObject = Object.create(null);
    if (!sessionId) return result;
    // Whitelist the fields even when the caller holds a larger invocation object.
    const scope = Object.freeze({ sessionId, threadId, signal });
    const selected = new Map<string, ContextProvider>();
    for (const provider of local) register(selected, provider.id, provider);
    for (const { provider, available } of this.#sources.values()) {
      if (available(scope)) register(selected, provider.id, provider);
    }
    for (const provider of selected.values()) {
      signal.throwIfAborted();
      const resolved = await raceAbort(Promise.resolve(provider.resolve(scope)), signal);
      const values: JsonObject = JSON.parse(encodeJson(resolved, 'object'));
      for (const [key, value] of Object.entries(values)) {
        if (
          !/^[a-zA-Z][a-zA-Z0-9_]*$/.test(key) ||
          key in globalThis ||
          ['input', 'yaml', 'escapeFn', 'constructor', 'prototype'].includes(key) ||
          Object.hasOwn(result, key)
        ) {
          throw new AppError('INVALID_REQUEST', 'Reserved or duplicate template variable: ' + provider.id + '.' + key);
        }
        result[key] = value;
      }
    }
    return result;
  }
}
