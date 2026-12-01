import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { statePathParts } from '../state-validation.ts';
import { resolveSRAssetUrl } from '../asset-url.ts';
import type { ReadStatus, SessionView, Sprite, Target, Value, WorldView } from '../stage-contract.ts';
import type { ComposerButton, SessionRuntime } from './runtime.ts';

export const RuntimeContext = createContext<SessionRuntime | null>(null);
export const WorldContext = createContext<WorldView | null>(null);
export type WorldInfo = Pick<WorldView, 'id' | 'name' | 'characters' | 'stateRoots' | 'resources'>;
export function worldView(
  info: WorldInfo,
  worldBase: string | null,
  stageBase: string | null,
  queryGlobal: WorldView['queryGlobal']
): WorldView {
  return {
    ...info,
    async queryGlobal(paths, options) {
      if (
        !Array.isArray(paths) ||
        paths.length > 100 ||
        paths.some((path) => typeof path !== 'string' || path.length > 2048 || !statePathParts(path))
      )
        throw Error('INVALID_STATE_PATH');
      return queryGlobal(paths, options);
    },
    assetUrl: (ref, source) => resolveSRAssetUrl(ref, source === 'stage' ? stageBase : worldBase),
  };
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
  const capabilities = useSyncExternalStore(r.watch, () => r.capabilities);
  return useMemo(
    () => ({ status, capabilities, runs: r.runs, events: r.events, send: r.send, setDraft: r.setDraft }),
    [r, status, capabilities]
  );
}
export function useSRStateAPI() {
  return useRuntime().state;
}
const noWatch = () => () => {};
export function useSRState(path: string, target: Target = { scope: 'message' }) {
  const runtime = useContext(RuntimeContext),
    world = useSRWorld();
  const { scope } = target,
    entryId = target.scope === 'message' ? target.entryId : undefined;
  if (!runtime && scope !== 'global') throw Error('STATE_SCOPE_NOT_ALLOWED');
  const identity = useSyncExternalStore(runtime?.watch ?? noWatch, () =>
    runtime
      ? JSON.stringify([
          runtime.connected,
          runtime.stateRevision,
          scope === 'message' && !entryId ? runtime.tip : null,
        ])
      : ''
  );
  const [view, setView] = useState<ReadStatus & { value: Value | undefined }>({
    loading: true,
    error: null,
    value: undefined,
  });
  const pending = useRef<AbortController | null>(null);
  const owner: Target = useMemo(() => (scope === 'message' ? { scope, entryId } : { scope }), [scope, entryId]);
  const refresh = useCallback(async () => {
    pending.current?.abort();
    const read = new AbortController();
    pending.current = read;
    setView((v) => ({ ...v, loading: true, error: null }));
    try {
      const rows = runtime
        ? await runtime.state.query(owner, [path], read)
        : await world.queryGlobal([path], read);
      if (!read.signal.aborted) setView({ value: rows[0]?.value, error: null, loading: false });
    } catch (reason) {
      if (!read.signal.aborted) setView({ value: undefined, error: reason as Error, loading: false });
    }
  }, [runtime, world, owner, path]);
  useEffect(() => {
    const off = runtime?.events.subscribe(['state.changed'], (e) => {
      if (
        e.data.scope === scope &&
        (!e.data.path ||
          e.data.path === path ||
          path.startsWith(e.data.path + '.') ||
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
    ...(runtime ? { set: async (value: Value) => (await runtime.state.update(owner, [{ path, value }]))[0] } : {}),
  };
}
export function useSRComposerButtons(buttons: readonly ComposerButton[]) {
  const r = useRuntime(),
    group = useRef(Symbol()),
    current = useRef(buttons);
  useLayoutEffect(() => {
    current.current = buttons;
  });
  const presentation = JSON.stringify(buttons.map(({ label, pressed, toggleIcon }) => ({ label, pressed, toggleIcon })));
  useLayoutEffect(() => {
    r.buttons.set(
      group.current,
      current.current.map(({ label, pressed, toggleIcon }, i) => ({
        label, pressed, toggleIcon, onClick: () => current.current[i]?.onClick(),
      }))
    );
    r.changed();
  }, [r, presentation]);
  useLayoutEffect(
    () => () => {
      r.buttons.delete(group.current);
      r.changed();
    },
    [r]
  );
}
/** A pane registers while away from its tail. Inline callback changes keep its registration order. */
export function useSRJumpToLatest(action: (() => void) | null) {
  const runtime = useRuntime(), current = useRef(action);
  const available = action !== null;
  useLayoutEffect(() => { current.current = action; });
  useLayoutEffect(() => {
    if (!available) return;
    const jump = () => current.current?.();
    runtime.jumpToLatestActions.add(jump);
    runtime.changed();
    return () => {
      runtime.jumpToLatestActions.delete(jump);
      runtime.changed();
    };
  }, [runtime, available]);
}

function useOutput(kind: 'characterSprite' | 'actionSuggestions') {
  const r = useRuntime();
  const connection = useSyncExternalStore(r.watch, () => r.connected);
  const [result, setResult] = useState<
    { items: readonly string[] | readonly Sprite[]; messageId: string | null } & ReadStatus
  >({ items: [], messageId: null, loading: true, error: null });
  useEffect(() => {
    let request: AbortController | undefined, execution: string | undefined;
    const clear = (messageId: string | null) => setResult({ items: [], messageId, loading: false, error: null });
    async function read() {
      request?.abort();
      const ac = new AbortController();
      request = ac;
      try {
        const page = await r.runs.query({ limit: 1 }, ac);
        if (ac.signal.aborted) return;
        const run = page.items[0],
          message = run?.messages.at(-1);
        execution = run?.assistantEntryId;
        const output =
          message?.role === 'assistant' && message.id === execution ? run.capabilities[kind] : undefined;
        setResult({
          items: output && ['success', 'partial_success'].includes(output.status) ? output.items : [],
          messageId: message?.id ?? null,
          error: null,
          loading: false,
        });
      } catch (reason) {
        if (!ac.signal.aborted) setResult({ items: [], messageId: null, error: reason as Error, loading: false });
      }
    }
    // A submission receipt and run.created may arrive in either order.
    const stopWatching = r.watch(() => {
      if (!r.active || r.active.assistantEntryId === execution) return;
      request?.abort();
      execution = r.active.assistantEntryId;
      clear(r.latestUserId);
    });
    const off = r.events.subscribe(
      [
        'message.deleted',
        'character_sprite.changed',
        'action_suggestions.created',
        'run.completed',
        'run.stopped',
      ],
      (e) => {
        if (e.event === 'message.deleted') {
          request?.abort();
          execution = e.data.assistantEntryId;
          clear(null);
        } else if (e.event === 'run.stopped' || e.event === 'run.completed') {
          if (!execution || execution === e.data.assistantEntryId) void read();
        } else if (
          e.event === (kind === 'characterSprite' ? 'character_sprite.changed' : 'action_suggestions.created')
        ) {
          if (!execution || execution === e.data.messageId) {
            request?.abort();
            execution = e.data.messageId;
            setResult({ messageId: execution, items: e.data.items, error: null, loading: false });
          }
        }
      }
    );
    if (connection) void read();
    return () => {
      request?.abort();
      off();
      stopWatching();
    };
  }, [r, kind, connection]);
  return result;
}
export function useSRCharacterSprites() {
  const { items, ...rest } = useOutput('characterSprite'),
    world = useSRWorld();
  return {
    ...rest,
    items: (items as readonly Sprite[]).map((i) => ({
      ...i,
      name: world.characters.find((c) => c.id === i.characterId)?.name ?? i.characterId,
    })),
  };
}
export function useSRActionSuggestions() {
  const { items, loading, error } = useOutput('actionSuggestions');
  return { items: items as readonly string[], loading, error };
}
