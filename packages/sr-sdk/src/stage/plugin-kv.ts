import { useEffect, useSyncExternalStore } from 'react';
import type { PluginView, Value } from '../stage-contract.ts';

type Entry = {
  saved?: Value;
  value?: Value;
  version: number;
  started: boolean;
  listeners: Set<() => void>;
  queue: Promise<void>;
};

export function createPluginKV(remote: Omit<PluginView['kv'], 'use'>): PluginView['kv'] {
  const entries = new Map<string, Entry>();
  function entryFor(key: string) {
    let entry = entries.get(key);
    if (!entry) {
      entry = {version: 0, started: false, listeners: new Set(), queue: Promise.resolve()};
      entries.set(key, entry);
    }
    return entry;
  }
  function publish(entry: Entry, value?: Value) {
    entry.value = value;
    for (const listener of entry.listeners) listener();
  }
  function write(key: string, value?: Value) {
    const entry = entryFor(key);
    const version = ++entry.version;
    publish(entry, value);
    const write = entry.queue.then(async () => {
      if (value === undefined) await remote.delete(key);
      else await remote.set(key, value);
      entry.saved = value;
    });
    entry.queue = write.catch(() => {
      if (entry.version === version) publish(entry, entry.saved);
    });
    return write;
  }
  return {
    get: async key => { await entries.get(key)?.queue; return remote.get(key); },
    list: remote.list,
    set: write,
    delete: key => write(key),
    use<T>(key: string, fallback: T) {
      const entry = entryFor(key);
      const value = useSyncExternalStore(
        listener => { entry.listeners.add(listener); return () => entry.listeners.delete(listener); },
        () => entry.value,
      );
      useEffect(() => {
        if (entry.started) return;
        entry.started = true;
        const version = entry.version;
        entry.queue = entry.queue.then(async () => {
          entry.saved = await remote.get(key);
          if (entry.version === version) publish(entry, entry.saved);
        }).catch(() => { entry.started = false; });
      }, [entry, key]);
      return [value === undefined ? fallback : value as T, next => { void write(key, next as Value).catch(() => {}); }];
    },
  };
}
