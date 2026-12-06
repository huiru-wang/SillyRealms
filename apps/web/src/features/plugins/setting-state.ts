import { useEffect, useSyncExternalStore } from 'react';
type Entry = {
  saved: unknown;
  value: unknown;
  version: number;
  started: boolean;
  listeners: Set<() => void>;
  queue: Promise<void>;
};
export function createPluginKV(
  rpc: (op: string, key: string, value?: unknown) => Promise<{ value?: unknown }>,
) {
  const entries = new Map<string, Entry>();
  return function usePluginKV<T>(key: string, fallback: T): [T, (next: T) => void] {
    if (!entries.has(key))
      entries.set(key, {
        saved: fallback,
        value: fallback,
        version: 0,
        started: false,
        listeners: new Set(),
        queue: Promise.resolve(),
      });
    const entry = entries.get(key)!;
    const notify = () => entry.listeners.forEach((listen) => listen());
    const value = useSyncExternalStore(
      (listen) => {
        entry.listeners.add(listen);
        return () => entry.listeners.delete(listen);
      },
      () => entry.value,
    );
    useEffect(() => {
      if (entry.started) return;
      entry.started = true;
      entry.queue = rpc('kv.get', key)
        .then((result) => {
          if (Object.hasOwn(result, 'value')) entry.saved = result.value;
          if (!entry.version) {
            entry.value = entry.saved;
            notify();
          }
        })
        .catch(() => {});
    }, [entry, key]);
    return [
      value as T,
      (next) => {
        const version = ++entry.version;
        entry.value = next;
        notify();
        entry.queue = entry.queue.then(async () => {
          try {
            await rpc('kv.set', key, next);
            entry.saved = next;
          } catch {
            if (entry.version === version) {
              entry.value = entry.saved;
              notify();
            }
          }
        });
      },
    ];
  };
}
