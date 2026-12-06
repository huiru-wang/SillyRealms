import { createContext, useCallback, useContext, useSyncExternalStore, type SetStateAction } from 'react';

export class UIState {
  private values = new Map<string, unknown>();
  private listeners = new Map<string, Set<() => void>>();
  private active = true;
  private panelKeys = new Map<string, (open: boolean) => void>();
  isOpen(key: string) {
    return this.values.get(key) === true;
  }
  bindPanel(key: string, initial: boolean, select: (open: boolean) => void) {
    this.read(key, initial);
    this.panelKeys.set(key, select);
  }
  read<T>(key: string, initial: T): T {
    if (!this.values.has(key)) this.values.set(key, initial);
    return this.values.get(key) as T;
  }
  write<T>(key: string, next: SetStateAction<T>) {
    if (!this.active) return;
    const current = this.values.get(key) as T;
    const value = typeof next === 'function' ? (next as (previous: T) => T)(current) : next;
    if (Object.is(current, value)) return;
    const panel = this.panelKeys.get(key);
    if (panel && typeof value !== 'boolean') throw Error('侧栏状态必须是布尔值');
    this.values.set(key, value);
    if (panel) panel(value as boolean);
    this.listeners.get(key)?.forEach((notify) => notify());
  }
  watch(key: string, notify: () => void) {
    const listeners = this.listeners.get(key) ?? new Set();
    listeners.add(notify);
    this.listeners.set(key, listeners);
    return () => {
      listeners.delete(notify);
    };
  }
  close() {
    this.active = false;
    this.listeners.clear();
    this.values.clear();
    this.panelKeys.clear();
  }
}
export const UIContext = createContext<UIState | null>(null);
export function useBoundState<T>(store: UIState, key: string, initial: T) {
  const subscribe = useCallback((notify: () => void) => store.watch(key, notify), [store, key]);
  const current = useSyncExternalStore(subscribe, () => store.read(key, initial));
  const set = useCallback((next: SetStateAction<T>) => store.write(key, next), [store, key]);
  return [current, set] as const;
}
export function useSRUIState<T>(key: string, initial: T) {
  const store = useContext(UIContext);
  if (!store) throw Error('UI_STATE_UNAVAILABLE');
  return useBoundState(store, key, initial);
}
