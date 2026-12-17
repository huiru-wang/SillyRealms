import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { useTranslation } from 'react-i18next';
import { DEFAULT_LOCALE, isAppLocale, type AppLocale } from '../locale';
import type { ReadStatus, SessionView, Target, Value, WorldView } from '../stage-contract.ts';
import type { Bindings, SRCapabilities } from './capabilities';
import type { SessionRuntime } from './runtime.ts';

export const RuntimeContext = createContext<SessionRuntime | null>(null);
export const WorldContext = createContext<WorldView | null>(null);
export const StateContext = createContext<SessionRuntime['state'] | null>(null);
export type WorldInfo = WorldView;
export function useSRLocale(): AppLocale {
  const { i18n } = useTranslation();
  return isAppLocale(i18n.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LOCALE;
}
export function useSRWorld() {
  const world = useContext(WorldContext);
  if (!world) throw Error('WORLD_UNAVAILABLE');
  return world;
}
function useRuntime() {
  const runtime = useContext(RuntimeContext);
  if (!runtime) throw Error('SESSION_UNAVAILABLE');
  return runtime;
}
export function useSRSession():SessionView { return useBoundSession(); }
export function useBoundSession(bindings?:Bindings,scope?:string): SessionView {
  const r = useRuntime();
  const runtimeConfig = useSyncExternalStore(r.watch, () => r.runtimeConfig);
  const status = useSyncExternalStore(r.watch, () => r.status);
  const latestRunId = useSyncExternalStore(r.watch, () => r.latestRunId);
  const view = useMemo(() => r.session(bindings?.command,scope,bindings?.lifetime),[r,bindings,scope]);
  return useMemo(() => ({ ...view, runtimeConfig, status, latestRunId }), [view,runtimeConfig,status,latestRunId]);
}
export const CapabilitiesContext = createContext<Bindings | null>(null);
function useBindings() {
  const bindings = useContext(CapabilitiesContext);
  if (!bindings) throw Error('CAPABILITIES_UNAVAILABLE');
  return bindings;
}
export function useSRCapabilities():SRCapabilities { return useBindings().capabilities; }
export function useSRAgent(){ return useBindings().agent; }
export function useSRModels(){ return useBindings().models; }
export function useSRStateAPI() {
  const runtime = useContext(RuntimeContext);
  const standalone = useContext(StateContext);
  const state = runtime?.state ?? standalone;
  if (!state) throw Error('WORLD_UNAVAILABLE');
  return state;
}
const noWatch = () => () => {};
export function useSRState(path: string, target: Target) {
  const runtime = useContext(RuntimeContext),
    state = useSRStateAPI();
  const { scope } = target;
  const identity = useSyncExternalStore(runtime?.watch ?? noWatch, () =>
    runtime
      ? JSON.stringify([
          runtime.connected,
          runtime.stateRevision,
        ])
      : ''
  );
  const [view, setView] = useState<ReadStatus & { value: Value | undefined }>({
    loading: true,
    error: null,
    value: undefined,
  });
  const pending = useRef<AbortController | null>(null);
  const owner: Target = useMemo(() => ({scope}), [scope]);
  const refresh = useCallback(async () => {
    pending.current?.abort();
    const read = new AbortController();
    pending.current = read;
    setView((v) => ({ ...v, loading: true, error: null }));
    try {
      const rows = await state.query(owner, [path], read);
      if (!read.signal.aborted) setView({ value: rows[0]?.value, error: null, loading: false });
    } catch (reason) {
      if (!read.signal.aborted) setView({ value: undefined, error: reason as Error, loading: false });
    }
  }, [state, owner, path]);
  useEffect(() => {
    const off = runtime?.events.subscribe(['state.changed'], (e) => {
      if (
        e.data.scope === scope &&
        (!e.data.path ||
          e.data.path === path ||
          path.startsWith(e.data.path + '.') ||
          path.startsWith(e.data.path + '[') ||
          e.data.path.startsWith(path + '[') ||
          e.data.path.startsWith(path + '.'))
      )
        void refresh();
    });
    void refresh();
    return () => {
      off?.();
      pending.current?.abort();
    };
  }, [runtime, refresh, identity, path, scope]);
  return {
    ...view,
    refresh,
    set: async (value:Value) => {
      const [result] = await state.update(owner,[{path,value}]);
      if (!runtime && result?.success) await refresh();
      return result;
    },
  };
}
