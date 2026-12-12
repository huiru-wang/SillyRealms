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
import { resolveSRAssetUrl } from '../asset-url.ts';
import type { ReadStatus, SessionView, Target, Value, WorldView } from '../stage-contract.ts';
import type { SessionRuntime } from './runtime.ts';

export const RuntimeContext = createContext<SessionRuntime | null>(null);
export const WorldContext = createContext<WorldView | null>(null);
export const StateContext = createContext<SessionRuntime['state'] | null>(null);
export type WorldInfo = Omit<WorldView, 'assetUrl'>;
export function worldView(
  info: WorldInfo,
  worldBase: string | null,
  stageBase: string | null
): WorldView {
  return {
    ...info,
    assetUrl: (ref, source) => resolveSRAssetUrl(ref, source === 'stage' ? stageBase : worldBase),
  };
}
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
export function useSRSession(): SessionView {
  const r = useRuntime();
  const status = useSyncExternalStore(r.watch, () => r.status);
  const latestRunId = useSyncExternalStore(r.watch, () => r.latestRunId);
  return useMemo(
    () => ({ status, latestRunId, runs: r.runs, events: r.events, send: r.send, setDraft: r.setDraft }),
    [r, status, latestRunId]
  );
}
export const CapabilitiesContext = createContext<ReturnType<typeof import('./capabilities').createCapabilities> | null>(null);
export function useSRCapabilities() {
  const capabilities = useContext(CapabilitiesContext);
  if (!capabilities) throw Error('CAPABILITIES_UNAVAILABLE');
  return capabilities;
}
export function useSRStateAPI() {
  const runtime = useContext(RuntimeContext);
  const standalone = useContext(StateContext);
  const state = runtime?.state ?? standalone;
  if (!state) throw Error('WORLD_UNAVAILABLE');
  return state;
}
const noWatch = () => () => {};
export function useSRState(path: string, target: Target = { scope: 'run' }) {
  const runtime = useContext(RuntimeContext),
    state = useSRStateAPI();
  const { scope } = target,
    runId = target.scope === 'run' ? target.runId : undefined;
  const identity = useSyncExternalStore(runtime?.watch ?? noWatch, () =>
    runtime
      ? JSON.stringify([
          runtime.connected,
          runtime.stateRevision,
          scope === 'run' && !runId ? runtime.latestRunId : null,
        ])
      : ''
  );
  const [view, setView] = useState<ReadStatus & { value: Value | undefined }>({
    loading: true,
    error: null,
    value: undefined,
  });
  const pending = useRef<AbortController | null>(null);
  const owner: Target = useMemo(() => (scope === 'run' ? { scope, runId } : { scope }), [scope, runId]);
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
