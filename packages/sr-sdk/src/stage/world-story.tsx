import { ActivityIcon } from '../activity-icon';
import type { ToolView } from '../tool-contract.ts';
import { mergeTool } from './merge-tool.ts';
import { mergeOutput } from './merge-output.ts';
import type { StageEvent } from '../stage-contract.ts';
import React from 'react';
import { useSRSession } from './context';
import type { Message, RunPage } from '../stage-contract';
import { MessageContent } from '../message-content';
import { ErrorNotification } from '../error-notification';
import { ReadingViewport, ReadingContext, StorySlots } from './reading-viewport';
import { createPortal } from 'react-dom';
import { TurnActions, type TurnPanel } from './turn-actions';
import { TurnDialog } from './run-state-dialog';

const segmenter =
  typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
const staggerMs = 60,
  revealMs = 400,
  pauseMs = 200;

const styles = `.sr-loading-text { position: relative; display: inline-block; max-width: 100%; color: var(--reading-muted, GrayText); vertical-align: baseline; }
.sr-loading-accessible {
  position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden;
  clip: rect(0, 0, 0, 0); clip-path: inset(50%); white-space: nowrap; border: 0;
}
.sr-loading-visual { position: relative; display: block; }
.sr-loading-reveal { display: block; }
.sr-loading-glyph { display: inline-block; white-space: pre; }
.sr-loading-char {
  animation: sr-loading-reveal var(--sr-loading-reveal-duration, 400ms) cubic-bezier(.2, .65, .3, 1) var(--sr-loading-char-delay, 0ms) both;
}
.sr-loading-shine { display: none; }
@supports (mask-image: linear-gradient(90deg, transparent, #000)) or (-webkit-mask-image: linear-gradient(90deg, transparent, #000)) {
  .sr-loading-shine {
    display: block; position: absolute; inset: 0; color: #fff; opacity: 0; pointer-events: none;
    -webkit-mask-image: linear-gradient(90deg, transparent 40%, rgb(0 0 0 / .35) 46%, #000 50%, rgb(0 0 0 / .35) 54%, transparent 60%);
    mask-image: linear-gradient(90deg, transparent 40%, rgb(0 0 0 / .35) 46%, #000 50%, rgb(0 0 0 / .35) 54%, transparent 60%);
    -webkit-mask-size: 300% 100%; mask-size: 300% 100%;
    -webkit-mask-repeat: no-repeat; mask-repeat: no-repeat;
    -webkit-mask-position: 100% 0; mask-position: 100% 0;
    animation: sr-loading-sweep 2s linear var(--sr-loading-shine-delay, 600ms) infinite;
  }
}
@keyframes sr-loading-reveal {
  from { opacity: 0; filter: blur(2px); transform: translateY(.25em); }
  to { opacity: 1; filter: blur(0); transform: translateY(0); }
}
@keyframes sr-loading-sweep {
  /* A 300%-wide mask moves its center from -50% to 150% of the text width. */
  0% { opacity: 1; -webkit-mask-position: 100% 0; mask-position: 100% 0; }
  60%, 100% { opacity: 1; -webkit-mask-position: 0% 0; mask-position: 0% 0; }
}
@media (prefers-reduced-motion: reduce) {
  .sr-loading-char { animation: none; opacity: 1; filter: none; transform: none; }
  .sr-loading-shine { display: none; animation: none; }
}
.sr-story {
  --_story-bg: var(--sr-story-bg, #faf9fc);
  --_story-surface: var(--sr-story-surface, #ffffff);
  --_story-text: var(--sr-story-text, #292734);
  --_story-muted: var(--sr-story-muted, #777382);
  --_story-line: var(--sr-story-line, #e6e3eb);
  --_story-accent: var(--sr-story-accent, #73629b);
  --_story-focus: var(--sr-story-focus, #8b76b6);
  --_story-danger: var(--sr-story-danger, #a33e52);
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  min-height: 0;
  container-type: inline-size;
  container-name: sr-story;
  color: var(--_story-text);
  background: var(--_story-bg);
  font-size: 14px;
  line-height: 1.6;
}
:root[data-theme="dark"] .sr-story {
  --_story-bg: var(--sr-story-bg, #1a1921);
  --_story-surface: var(--sr-story-surface, #22212b);
  --_story-text: var(--sr-story-text, #e5e2eb);
  --_story-muted: var(--sr-story-muted, #a39dad);
  --_story-line: var(--sr-story-line, #37323f);
  --_story-accent: var(--sr-story-accent, #b4a1d8);
  --_story-focus: var(--sr-story-focus, #b7a0e7);
  --_story-danger: var(--sr-story-danger, #e99aab);
}
.sr-story .sr-chat-messages {
  min-width: 0; padding: clamp(20px, 4cqi, 40px) clamp(16px, 4cqi, 32px) 0; display: flex; flex-direction: column; align-items: center; gap: clamp(24px, 4cqi, 40px);
}
.sr-story .sr-turn {
  width: 100%; max-width: 680px; min-width: 0; display: flex; flex-direction: column;
}
.sr-turn > .sr-tools {
  margin-block-start: 12px; font-size: 13px; line-height: 1.6;
  color: var(--_story-text); color: color-mix(in srgb, var(--_story-muted) 65%, var(--_story-text));
  overflow-wrap: anywhere;
}
.sr-tool, .sr-tools summary { display: flex; align-items: flex-start; gap: 8px; padding-block: 4px; }
.sr-tools summary {
  min-height: var(--touch-target, 32px); box-sizing: border-box; align-items: center;
  list-style: none; cursor: pointer; width: fit-content; max-width: 100%;
}
.sr-tools summary::-webkit-details-marker { display: none; }
.sr-tools summary::after {
  content: ''; flex: none; width: 5px; height: 5px; margin: -3px 3px 0 1px;
  border: solid currentColor; border-width: 0 1.5px 1.5px 0; transform: rotate(45deg);
}
.sr-tools[open] summary::after { transform: rotate(225deg); margin-block-start: 3px; }
.sr-tools summary:hover { color: var(--_story-text); }
.sr-tools summary:focus-visible { outline: 2px solid var(--_story-focus); outline-offset: 3px; }
.sr-tools [data-activity-icon] { flex: none; color: var(--_story-accent); }
.sr-tool > svg { margin-block-start: calc((1lh - 18px) / 2); }
.sr-tools[open] .sr-tool { margin-inline-start: 9px; padding-inline-start: 16px; border-inline-start: 1px solid var(--_story-line); }
.sr-tool[data-status="failed"], .sr-tool[data-status="failed"] > svg { color: var(--_story-danger); }
.sr-tool[data-status="interrupted"] > svg { color: inherit; }
@media (prefers-reduced-motion: no-preference) {
  .sr-tools [data-status="running"] ellipse {
    transform-origin: center; animation: sr-orbit 3.6s ease-in-out infinite;
  }
  .sr-tools [data-status="running"] g:first-child ellipse { --orbit-angle: 12deg; }
  .sr-tools [data-status="running"] circle { animation: sr-nucleus 1.8s ease-in-out infinite; }
}
@keyframes sr-orbit {
  0%, 100% { transform: rotate(0deg); }
  50% { transform: rotate(var(--orbit-angle, -12deg)); }
}
@keyframes sr-nucleus { 50% { opacity: .42; } }
.sr-turn > :is(.sr-message, .sr-tools) + .sr-message { margin-block-start: clamp(24px, 4cqi, 40px); }
.sr-turn-actions {
  margin-block-start: 8px; display: flex; align-items: center; gap: var(--control-gap, 4px);
  color: var(--_story-muted); font-size: 12px;
}
.sr-turn-actions button, .sr-turn-dialog button {
  border: 0; background: transparent; color: inherit; font: inherit; cursor: pointer;
  min-width: var(--touch-target, 32px); min-height: var(--touch-target, 32px); padding: 0 8px; border-radius: 6px;
}
.sr-turn-actions button { display: inline-flex; align-items: center; justify-content: center; gap: 6px; }
.sr-turn-actions svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; }
.sr-turn-actions button:disabled { opacity: .5; cursor: default; }
.sr-turn-actions button:enabled:hover, .sr-turn-dialog button:hover { background: var(--_story-line); color: var(--_story-text); }
.sr-turn-actions button:focus-visible, .sr-turn-dialog :is(button, summary, textarea):focus-visible {
  outline: 2px solid var(--_story-focus); outline-offset: 2px;
}
.sr-turn-dialog {
  box-sizing: border-box; width: min(440px, calc(100% - 32px)); max-height: calc(100dvh - 32px);
  padding: 0; margin: auto; overflow: hidden; border: 1px solid var(--_story-line); border-radius: var(--radius-panel, 12px);
  background: var(--_story-surface); color: var(--_story-text); font: inherit;
}
.sr-turn-dialog[open] { display: flex; flex-direction: column; }
.sr-turn-dialog[data-panel="state"] {
  --state-gutter: 24px; --state-label-width: clamp(96px, 25%, 152px);
  width: min(680px, calc(100% - 48px)); max-height: min(640px, 74dvh);
}
.sr-turn-dialog::backdrop { background: rgb(0 0 0 / .48); }
.sr-turn-dialog header { flex: none; display: flex; align-items: center; justify-content: space-between; padding: 8px 16px; border-bottom: 1px solid var(--_story-line); }
.sr-turn-dialog header button { font-size: 20px; }
.sr-turn-dialog[data-panel="state"] header { padding: 16px var(--state-gutter); gap: 12px; }
.sr-turn-dialog[data-panel="state"] header > div { display: flex; align-items: baseline; flex-wrap: wrap; gap: 2px 16px; }
.sr-turn-dialog[data-panel="state"] header h2 { font-size: 20px; font-weight: 600; line-height: 1.4; }
.sr-turn-dialog[data-panel="state"] header button { color: var(--_story-muted); }
.sr-turn-dialog h2 { margin: 0; font-size: 18px; }
.sr-turn-dialog time, .sr-state-field dt { color: var(--_story-muted); }
.sr-turn-dialog time { font-size: 12px; }
.sr-turn-dialog-body { overflow: auto; overscroll-behavior: contain; padding: 16px; overflow-wrap: anywhere; }
.sr-turn-dialog[data-panel="state"] .sr-turn-dialog-body { padding: 4px var(--state-gutter) 12px; scrollbar-width: thin; }
.sr-turn-dialog-body textarea { width: 100%; box-sizing: border-box; min-height: 8em; color: inherit; background: var(--_story-bg); }
.sr-turn-dialog-body p { margin: 0; }
.sr-state-group > summary {
  box-sizing: border-box; display: flex; align-items: center; gap: 12px; list-style: none; cursor: pointer;
  min-height: 36px; padding-block: 6px; font-size: 14px; font-weight: 600; line-height: 1.5;
}
.sr-state-group > summary::-webkit-details-marker { display: none; }
.sr-state-group > summary::after {
  content: ''; flex: none; width: 7px; height: 7px; margin-inline: auto 4px;
  border: solid var(--_story-muted); border-width: 0 1.5px 1.5px 0; transform: rotate(-45deg);
}
.sr-state-group[open] > summary::after { transform: rotate(45deg); }
.sr-state-group > summary:hover { color: var(--_story-accent); }
.sr-turn-dialog-body > .sr-state-group > summary { min-height: 54px; font-size: 16px; }
.sr-state-preview {
  flex: 1; min-width: 0; text-align: end; overflow: hidden; white-space: nowrap; text-overflow: ellipsis;
  font-size: 13px; font-weight: 400; color: var(--_story-muted);
}
.sr-state-group[open] { padding-bottom: 10px; }
.sr-state-group .sr-state-group { margin-inline-start: 2px; padding-inline-start: 14px; border-inline-start: 1px solid var(--_story-line); }
.sr-state-field { display: grid; grid-template-columns: var(--state-label-width) minmax(0, 1fr); gap: 16px; margin: 0; padding-block: 6px; font-size: 15px; line-height: 1.65; }
.sr-state-field dd, .sr-state-value { margin: 0; white-space: pre-wrap; }
.sr-state-value { font-size: 15px; line-height: 1.65; }
.sr-turn-dialog-body > .sr-state-group + .sr-state-group { border-top: 1px solid var(--_story-line); }
@container sr-story (max-width: 500px) {
  .sr-turn-dialog { width: 100%; max-width: 100%; margin: auto auto 0; border-radius: 12px 12px 0 0; }
  .sr-turn-dialog-body { padding-bottom: calc(16px + env(safe-area-inset-bottom)); }
  .sr-turn-dialog[data-panel="state"] { width: 100%; --state-gutter: 16px; --state-label-width: min(28%, 96px); }
  .sr-turn-dialog[data-panel="state"] header { padding-block: 12px; }
  .sr-turn-dialog-body > .sr-state-group > summary { min-height: 48px; }
  .sr-turn-dialog[data-panel="state"] .sr-turn-dialog-body { padding-bottom: calc(8px + env(safe-area-inset-bottom)); }
}
.sr-story .sr-message {
  width: 100%; max-width: 680px; min-width: 0; flex: none; display: block; margin: 0;
  padding: 0; color: var(--_story-text); text-align: start;
  border: 0; border-radius: 0; background: transparent; box-shadow: none;
}
.sr-story .sr-message.user {
  padding: 8px 14px; background: var(--_story-surface); border-radius: var(--radius-panel, 12px);
  width: fit-content; max-width: min(85%, 34em); align-self: flex-end;
}
.sr-story .sr-reasoning { margin: 0 0 12px; min-width: 0; }
.sr-story .sr-reasoning summary {
  box-sizing: border-box; display: flex; align-items: center; gap: 6px; width: fit-content;
  min-height: var(--touch-target, 40px); padding: 8px 0; color: var(--_story-muted);
  font-size: 13px; font-weight: 500; line-height: 24px; cursor: pointer; list-style: none;
}
.sr-story .sr-reasoning summary::-webkit-details-marker { display: none; }
.sr-story .sr-reasoning summary::after {
  content: ''; width: 6px; height: 6px; border: solid currentColor; border-width: 1.5px 1.5px 0 0;
  transform: rotate(45deg);
}
.sr-story .sr-reasoning[open] > summary::after { transform: rotate(135deg); }
.sr-story .sr-reasoning summary:hover { color: var(--_story-text); }
.sr-story .sr-reasoning .sr-loading-text { color: inherit; }
.sr-story .sr-reasoning .sr-loading-shine { color: var(--_story-text); }
.sr-story .sr-reasoning :is(summary, .sr-reasoning-content):focus-visible {
  outline: 2px solid var(--_story-focus); outline-offset: 2px;
}
.sr-story .sr-reasoning-content {
  box-sizing: border-box; max-block-size: 6lh; overflow-y: auto; overscroll-behavior-y: contain;
  scrollbar-width: thin; scrollbar-color: var(--_story-line) transparent;
  padding-inline: 12px; border-inline-start: 2px solid var(--_story-line);
  color: var(--_story-muted); font-size: 13px; line-height: 1.75; white-space: pre-wrap; overflow-wrap: anywhere;
}
@media(max-width:600px){.sr-story .sr-chat-messages{padding-inline:14px;gap:20px}.sr-turn > .sr-message + .sr-message{margin-block-start:20px}}
`;

function waitingText(text: string) {
  const characters = segmenter ? Array.from(segmenter.segment(text), (item) => item.segment) : [text];
  const shineDelay = Math.max(0, characters.length - 1) * staggerMs + revealMs + pauseMs;
  const glyphs = (reveal: boolean) =>
    characters.map((character, index) =>
      /^(?:\r\n|[\r\n\u2028\u2029])$/u.test(character) ? (
        <br key={index} />
      ) : (
        <span
          key={index}
          className={'sr-loading-glyph' + (reveal ? ' sr-loading-char' : '')}
          style={reveal ? ({ '--sr-loading-char-delay': index * staggerMs + 'ms' } as React.CSSProperties) : undefined}
        >
          {character}
        </span>
      )
    );
  return (
    <span className="sr-loading-text">
      <span className="sr-loading-accessible">{text}</span>
      <span
        key={text}
        className="sr-loading-visual"
        aria-hidden="true"
        style={
          {
            '--sr-loading-shine-delay': shineDelay + 'ms',
            '--sr-loading-reveal-duration': revealMs + 'ms',
          } as React.CSSProperties
        }
      >
        <span className="sr-loading-reveal">{glyphs(true)}</span>
        <span className="sr-loading-shine">{glyphs(false)}</span>
      </span>
    </span>
  );
}

function Reasoning({ text, live }: { text: string; live: boolean }) {
  const details = React.useRef<HTMLDetailsElement>(null);
  const viewport = React.useRef<HTMLDivElement>(null);
  const following = React.useRef(true);

  React.useLayoutEffect(() => {
    const el = viewport.current;
    if (live && following.current && details.current?.open && el) el.scrollTop = el.scrollHeight;
  }, [live, text]);

  return (
    <details className="sr-reasoning" ref={details} onToggle={event => {
      const el = viewport.current;
      if (!event.currentTarget.open || !el) return;
      following.current = true;
      el.scrollTop = live ? el.scrollHeight : 0;
    }}>
      <summary>{live ? waitingText('思考中') : '思考完成'}</summary>
      <div ref={viewport} tabIndex={0} className="sr-reasoning-content" onScroll={event => {
        const el = event.currentTarget;
        following.current = el.scrollHeight - el.clientHeight - el.scrollTop <= 2;
      }}>{text}</div>
    </details>
  );
}

function ToolActivity({ tools }: { tools: readonly ToolView[] }) {
  if (!tools.length) return null;
  const rows = tools.map(tool =>
    <div key={JSON.stringify([tool.assistantEntryId, tool.toolCallId])} className="sr-tool" data-status={tool.status}>
      <ActivityIcon kind="atom" />
      <span>{tool.label} · {tool.status === 'running' ? waitingText(tool.summary) : tool.summary}</span>
    </div>);
  if (tools.length === 1) return <div className="sr-tools" role="status">{rows}</div>;
  const labels = { running: '执行中', success: '成功', failed: '失败', interrupted: '中断' };
  const counts = Object.entries(labels).flatMap(([status, label]) => {
    const count = tools.filter(item => item.status === status).length;
    return count ? [count + ' 次' + label] : [];
  });
  const running = tools.some(tool => tool.status === 'running');
  return <details className="sr-tools">
    <summary aria-live="polite" data-status={running ? 'running' : undefined}>
      <ActivityIcon kind="atom" />
      <span>{tools.length} 次工具调用 · {counts.join('，')}</span>
    </summary>
    {rows}
  </details>;
}

const emptyPage: RunPage = { items: [], nextCursor: null, hasMore: false, tipEntryId: null, activeRunId: null };
export function WorldStory() {
  const viewport = React.useContext(ReadingContext);
  return viewport ? <Messages /> : <ReadingViewport><Messages /></ReadingViewport>;
}
function Messages() {
  const viewport = React.useContext(ReadingContext)!;
  const slots = React.useContext(StorySlots);
  const { runs, events, status } = useSRSession();
  const [panel, setPanel] = React.useState<TurnPanel | null>(null);
  const [page, renderPage] = React.useState(emptyPage);
  const [error, setError] = React.useState(''),
    [attempt, retry] = React.useState(0),
    [loading, setLoading] = React.useState(false);
  const pending = React.useRef<AbortController | null>(null),
    list = React.useRef<HTMLDivElement>(null);
  const currentPage = React.useRef(emptyPage);
  const setPage = React.useCallback((update: (previous: RunPage) => RunPage) => {
    const next = update(currentPage.current);
    currentPage.current = next;
    renderPage(next);
  }, []);
  const anchor = React.useRef<{ id: string; offset: number } | null>(null);
  const refreshRef = React.useRef<(() => void) | null>(null);
  const online = status !== 'unknown';
  React.useEffect(() => {
    let closed = false;
    type Update = StageEvent<'run.delta' | 'run.tool'>;
    let buffered: Update[] | null = null;
    const repairs = new Map<string, { controller: AbortController; events: Update[] }>();
    function cancelRepairs() {
      for (const repair of repairs.values()) repair.controller.abort();
      repairs.clear();
    }
    function merge(page: RunPage, event: Update) {
      if (event.event === 'run.tool') return mergeTool(page, event);
      const next = mergeOutput(page, event);
      if (next !== page) return next;
      const run = page.items.find(item => item.id === event.data.runId);
      const message = run?.messages.find(item => item.id === event.data.messageId);
      return message && message.status !== 'streaming' ? page : undefined;
    }
    function applyUpdate(event: Update) {
      const { runId } = event.data;
      const repair = repairs.get(runId);
      if (repair) { repair.events.push(event); return; }
      const before = currentPage.current;
      const next = merge(before, event);
      if (next) { if (next !== before) setPage(() => next); return; }
      const controller = new AbortController();
      const events = [event];
      repairs.set(runId, { controller, events });
      void runs.get(runId, controller).then(saved => {
        if (controller.signal.aborted) return;
        setPage(page => {
          const items = page.items.some(item => item.id === runId)
            ? page.items.map(item => item.id === runId ? saved : item) : [...page.items, saved];
          return events.reduce<RunPage>((state, event) => merge(state, event) ?? state, { ...page, items });
        });
      }).catch(() => {
        if (!controller.signal.aborted) void recent(false);
      }).finally(() => {
        if (repairs.get(runId)?.controller === controller) repairs.delete(runId);
      });
    }
    async function recent(reset: boolean) {
      cancelRepairs();
      pending.current?.abort();
      buffered = [];
      const ac = new AbortController();
      pending.current = ac;
      setLoading(true);
      try {
        const result = await runs.query({ limit: 5 }, ac);
        if (ac.signal.aborted || closed) return;
        setError('');
        const updates = buffered ?? [];
        buffered = null;
        const snapshot = result;
        setPage((previous) => {
          if (reset || !snapshot.items.some((item) => previous.items.some((old) => old.id === item.id)))
            return snapshot;
          const existing = new Map(previous.items.map((item) => [item.id, item]));
          for (const item of snapshot.items) existing.set(item.id, item);
          return {
            ...snapshot,
            items: [...existing.values()],
            nextCursor: previous.nextCursor,
            hasMore: previous.hasMore,
          };
        });
        for (const update of updates) applyUpdate(update);
      } catch (reason) {
        if (!ac.signal.aborted) {
          buffered = null;
          setError(reason instanceof Error ? reason.message : String(reason));
        }
      } finally {
        if (!ac.signal.aborted) setLoading(false);
      }
    }
    const off = events.subscribe(
      ['run.created', 'run.delta', 'run.completed', 'run.stopped', 'run.tool'],
      (e) => {
        if (e.event === 'run.delta' || e.event === 'run.tool') {
          if (buffered) buffered.push(e);
          else applyUpdate(e);
        } else {
          void recent(false);
        }
      }
    );
    refreshRef.current = () => { void recent(false); };
    if (online) void recent(true);
    return () => {
      refreshRef.current = null;
      closed = true;
      cancelRepairs();
      off();
      pending.current?.abort();
    };
  }, [runs, events, online, attempt, setPage]);
  React.useEffect(() => {
    if (status === 'generating') refreshRef.current?.();
  }, [status]);
  async function earlier() {
    if (!page.nextCursor || loading) return;
    const ac = new AbortController();
    pending.current?.abort();
    pending.current = ac;
    setLoading(true);
    try {
      const older = await runs.query({ limit: 5, cursor: page.nextCursor }, ac);
      if (ac.signal.aborted) return;
      const first = list.current?.querySelector<HTMLElement>('[data-message]');
      if (first) anchor.current = { id: first.dataset.message!, offset: first.getBoundingClientRect().top };
      setPage((prev) => ({
        ...prev,
        items: [...older.items.filter((item) => !prev.items.some((r) => r.id === item.id)), ...prev.items],
        hasMore: older.hasMore,
        nextCursor: older.nextCursor,
      }));
      setError('');
    } catch (reason) {
      if (!ac.signal.aborted) setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      if (!ac.signal.aborted) setLoading(false);
    }
  }
  React.useLayoutEffect(() => {
    const saved = anchor.current;
    if (!saved) return;
    anchor.current = null;
    const scroller = list.current?.closest<HTMLElement>('.sr-reading-scroll');
    const item = list.current?.querySelector<HTMLElement>('[data-message="' + CSS.escape(saved.id) + '"]');
    if (scroller && item) scroller.scrollTop += item.getBoundingClientRect().top - saved.offset;
  }, [page]);
  function message(m: Message, runId: string) {
    return (
      <article
        data-message={m.id}
        key={m.id}
        className={'sr-message ' + m.role}
        aria-label={m.role === 'user' ? '玩家' : '故事'}
      >
        {m.role === 'assistant' && m.reasoning_content &&
          <Reasoning text={m.reasoning_content} live={m.status === 'streaming' && !m.content} />}
        {m.content && <MessageContent styleByRole message={m} runId={runId} />}
      </article>
    );
  }
  return (
    <>
    {slots.before}
    <section className="sr-story">
      <style>{styles}</style>
      <div className="sr-chat-messages" ref={list}>
        {loading && !page.items.length && waitingText('读取轮次…')}
        {page.hasMore && (
          <button disabled={loading || !online} onClick={() => void earlier()}>
            更早的轮次
          </button>
        )}
        {error && <><ErrorNotification message={error}/><button onClick={() => retry((n) => n + 1)}>重试</button></>}
        {page.items.map(run => (
          <section className="sr-turn" data-run={run.id} key={run.id}>
            {run.messages.map(item => <React.Fragment key={item.id}>
              {message(item, run.id)}
              <ToolActivity tools={run.tools.filter(tool => tool.afterMessageId === item.id)} />
            </React.Fragment>)}
            {run.finishedAt !== null && <TurnActions run={run} open={setPanel}/>}
          </section>
        ))}
      </div>
      {panel && <TurnDialog panel={panel} close={() => setPanel(null)}/>}
    </section>
    {slots.after}
    {viewport.away && viewport.layer && createPortal(
      <button className="sr-story-latest" aria-label="回到最新" title="回到最新" onClick={viewport.jump}>↓</button>,
      viewport.layer
    )}
    </>
  );
}
