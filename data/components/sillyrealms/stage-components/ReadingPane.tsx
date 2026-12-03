import React from 'react';
import { SR, compileVN, useSRComposerButtons, useSRJumpToLatest, useSRSession, useSRWorld, type VNScene } from '@sillyrealms/sdk';
import VisualNovel from './VisualNovel';

const styles = `
.sr-reading-pane {
  position: relative; height: 100%; min-height: 0; min-width: 0;
  color: var(--sr-story-text, CanvasText); background: var(--sr-story-bg, Canvas);
}
.sr-reading-scroll {
  height: 100%; overflow: auto; overscroll-behavior-y: contain; overflow-anchor: none;
  scrollbar-width: thin; scrollbar-color: color-mix(in srgb, currentColor 25%, transparent) transparent;
}
.sr-reading-pane[data-vn-playing] > .sr-reading-scroll { visibility:hidden; }
.sr-vn-reading { position:absolute; inset:0; overflow:auto; overscroll-behavior:contain;
  padding:var(--space-3,12px) var(--space-3,12px) calc(var(--sr-composer-inset,0px) + var(--space-6,24px)); }
.sr-vn-reading > *, .sr-vn-notice { max-width:900px; margin-inline:auto; }
.sr-vn-notice { display:flex; gap:8px; align-items:center; color:var(--sr-story-text,CanvasText); }
.sr-vn-notice button { font:inherit; color:inherit; padding:6px 12px; border-radius:8px; cursor:pointer;
  border:1px solid var(--sr-story-line,currentColor); background:var(--sr-story-surface,Canvas); }
.sr-reading-flow { padding-bottom: calc(var(--sr-composer-inset, 0px) + var(--space-6, 24px)); }
`;

type Act = { id: string; scene: VNScene; xml: string };
type Playback = { current: Act | null; next: Act | null; ended: boolean };
const empty: Playback = { current: null, next: null, ended: false };

function useVNMode(available: boolean) {
  const { runs, events, status } = useSRSession();
  const world = useSRWorld();
  const [enabled, setEnabled] = React.useState(false);
  const [playback, setPlayback] = React.useState(empty);
  const currentAct = React.useRef(playback.current);
  currentAct.current = playback.current;
  const [error, setError] = React.useState('');
  const [attempt, setAttempt] = React.useState(0);
  useSRComposerButtons(available ? [{ label: 'VN 模式', pressed: enabled, onClick() {
    setEnabled(value => !value);
    setPlayback(empty);
    setError('');
  } }] : []);

  const online = status !== 'unknown';
  React.useEffect(() => {
    if (!available || !enabled || !online) return;
    let request: AbortController | undefined;
    // Until a deletion or regeneration, the previous scan's newest settled run is
    // a boundary: earlier pages cannot supply a newer playable scene.
    let boundary: string | undefined;
    let latest: Act | null = null;
    async function refresh(changedRunId?: string) {
      request?.abort();
      const ac = new AbortController();
      request = ac;
      try {
        let cursor: string | undefined;
        let newestSettled: string | undefined;
        let found: Act | null = null;
        // Revalidate the displayed reply after reconnecting or invalidating the history.
        const restore = boundary ? null : currentAct.current;
        let retained = !restore;
        let passedChange = !changedRunId;
        search: do {
          const page = await runs.query({ limit: 5, cursor }, ac);
          if (ac.signal.aborted) return;
          for (const run of [...page.items].reverse()) {
            if (run.id === changedRunId) passedChange = true;
            if (run.status === 'running' || run.status === 'stopping') continue;
            newestSettled ??= run.assistantEntryId;
            if (passedChange && run.id !== changedRunId && run.assistantEntryId === boundary) {
              found = latest;
              break search;
            }
            const vn = run.capabilities.vn;
            if (vn?.status !== 'success' || !run.messages.some(m => m.role === 'assistant' && m.id === run.assistantEntryId)) continue;
            if (restore?.id === run.assistantEntryId && restore.xml === vn.rawXml) retained = true;
            if (found) {
              if (retained) break search;
              continue;
            }
            try {
              const scene = compileVN({ xml: vn.rawXml, characters: world.characters, resources: world.resources },
                { resolveAsset: ref => world.assetUrl(ref) });
              found = { id: run.assistantEntryId, scene, xml: vn.rawXml };
              if (retained) break search;
            } catch {
              // Custom protocols can have successful envelopes without any VN v1 pages.
            }
          }
          cursor = page.hasMore ? page.nextCursor ?? undefined : undefined;
        } while (cursor);
        boundary = newestSettled;
        latest = found;
        const act = found;
        setError('');
        setPlayback(previous => {
          if (!act) return empty;
          if (previous.current?.id === act.id) return { ...previous, next: null };
          if (!previous.current || previous.ended || (!retained && previous.current.id === restore?.id)) return { current: act, next: null, ended: false };
          return { ...previous, next: act };
        });
      } catch (reason) {
        if (!ac.signal.aborted) setError(reason instanceof Error ? reason.message : String(reason));
      }
    }
    const off = events.subscribe(['run.created', 'message.deleted', 'run.completed', 'run.stopped'], event => {
      if (event.event === 'run.created' && !event.data.deletedMessageIds.length) return;
      if (event.event === 'run.created' || event.event === 'message.deleted') {
        const ids = event.event === 'run.created' ? event.data.deletedMessageIds : [event.data.messageId];
        boundary = undefined;
        setPlayback(previous => previous.current && ids.includes(previous.current.id) ? empty :
          previous.next && ids.includes(previous.next.id) ? { ...previous, next: null } : previous);
      }
      void refresh(event.data.runId);
    });
    void refresh();
    return () => { off(); request?.abort(); };
  }, [available, enabled, online, runs, events, world, attempt]);

  return { ...playback, error, retry: () => setAttempt(n => n + 1),
    playNext: () => setPlayback(p => p.next ? { current: p.next, next: null, ended: false } : p),
    setEnded: (id: string, ended: boolean) => setPlayback(p => p.current?.id === id && p.ended !== ended ? { ...p, ended } : p),
  };
}

export default function ReadingPane({ children, vnMode = true }: { children: React.ReactNode; vnMode?: boolean }) {
  const vn = useVNMode(vnMode);
  const act = vnMode ? vn.current : null;
  const viewport = React.useRef<HTMLDivElement>(null);
  const flow = React.useRef<HTMLDivElement>(null);
  const following = React.useRef(true);
  const [away, setAway] = React.useState(false);

  function jump() {
    const el = viewport.current;
    if (el) el.scrollTop = el.scrollHeight;
    following.current = true;
    setAway(false);
  }

  useSRJumpToLatest(away && !act ? jump : null);

  React.useLayoutEffect(() => {
    const el = viewport.current!;
    const observer = new ResizeObserver(() => {
      if (following.current) el.scrollTop = el.scrollHeight;
    });
    observer.observe(el);
    observer.observe(flow.current!, { box: 'border-box' });
    return () => observer.disconnect();
  }, []);

  return (
    <div className="sr-reading-pane" data-vn-playing={act ? true : undefined}>
      <style>{styles}</style>
      <div className="sr-reading-scroll" inert={Boolean(act)} ref={viewport} onScroll={(event) => {
        const el = event.currentTarget;
        following.current = el.scrollHeight - el.clientHeight - el.scrollTop < 48;
        setAway(!following.current);
      }}>
        <div className="sr-reading-flow" ref={flow}>{children}
          {!act && vn.error && <div className="sr-vn-notice"><SR.ErrorNotification message={vn.error}/><button onClick={vn.retry}>重试读取演出</button></div>}
        </div>
      </div>
      {act && <section className="sr-vn-reading" key={act.id} aria-label="视觉小说">
        {vn.next && <div className="sr-vn-notice"><button onClick={vn.playNext}>播放新一幕</button></div>}
        {vn.error && <div className="sr-vn-notice"><SR.ErrorNotification message={vn.error}/><button onClick={vn.retry}>重试读取演出</button></div>}
        <VisualNovel scene={act.scene} xml={act.xml} onEndedChange={ended => vn.setEnded(act.id, ended)} />
      </section>}
    </div>
  );
}
