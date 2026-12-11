import React from 'react';
import { useSRSession } from './context';
import type { Message, RunPage } from '../stage-contract';
import { MessageContent } from '../message-content';
import { ErrorNotification } from '../error-notification';
import { ReadingViewport, ReadingContext, StorySlots } from './reading-viewport';
import { createPortal } from 'react-dom';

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
.sr-story .sr-message {
  width: 100%; max-width: 680px; min-width: 0; flex: none; display: block; margin: 0;
  padding: 0; color: var(--_story-text); text-align: start;
  border: 0; border-radius: 0; background: transparent; box-shadow: none;
}
.sr-story .sr-message.user {
  padding: 8px 14px; background: var(--_story-surface); border-radius: var(--radius-panel, 12px);
  width: fit-content; max-width: min(85%, 34em); align-self: flex-end;
  /* Align to the reading column's right edge, including on very wide stages. */
  margin-inline-end: max(0px, calc((100% - 680px) / 2));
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
@media(max-width:600px){.sr-story .sr-chat-messages{padding-inline:14px;gap:20px}}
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

type Live = { id: string; runId: string; content: string; thought: string; missing: boolean };
const emptyPage: RunPage = { items: [], nextCursor: null, hasMore: false, tipEntryId: null, activeRunId: null };
export function WorldStory() {
  const viewport = React.useContext(ReadingContext);
  return viewport ? <Messages /> : <ReadingViewport><Messages /></ReadingViewport>;
}
function Messages() {
  const viewport = React.useContext(ReadingContext)!;
  const slots = React.useContext(StorySlots);
  const { runs, events, status } = useSRSession();
  const [page, setPage] = React.useState(emptyPage),
    [live, setLive] = React.useState<Live | null>(null);
  const [error, setError] = React.useState(''),
    [attempt, retry] = React.useState(0),
    [loading, setLoading] = React.useState(false);
  const pending = React.useRef<AbortController | null>(null),
    list = React.useRef<HTMLDivElement>(null);
  const anchor = React.useRef<{ id: string; offset: number } | null>(null);
  const refreshRef = React.useRef<(() => void) | null>(null);
  const online = status !== 'unknown';
  React.useEffect(() => {
    let activeId: string | undefined,
      closed = false;
    const closedIds = new Set<string>();
    async function recent(reset: boolean) {
      pending.current?.abort();
      const ac = new AbortController();
      pending.current = ac;
      setLoading(true);
      try {
        const result = await runs.query({ limit: 5 }, ac);
        if (ac.signal.aborted || closed) return;
        setError('');
        const latest = result.items.at(-1);
        activeId = result.activeRunId === latest?.id ? latest.assistantEntryId : undefined;
        setLive((previous) =>
          activeId && latest
            ? previous?.id === activeId
              ? previous
              : { id: activeId, runId: latest.id, content: '', thought: '', missing: true }
            : null
        );
        setPage((previous) => {
          if (reset || !result.items.some((item) => previous.items.some((old) => old.id === item.id)))
            return result;
          const existing = new Map(previous.items.map((item) => [item.id, item]));
          for (const item of result.items) existing.set(item.id, item);
          return {
            ...result,
            items: [...existing.values()],
            nextCursor: previous.nextCursor,
            hasMore: previous.hasMore,
          };
        });
      } catch (reason) {
        if (!ac.signal.aborted) setError(reason instanceof Error ? reason.message : String(reason));
      } finally {
        if (!ac.signal.aborted) setLoading(false);
      }
    }
    const off = events.subscribe(
      ['run.created', 'run.delta', 'run.completed', 'run.stopped', 'message.deleted'],
      (e) => {
        if (e.event === 'run.created') {
          activeId = e.data.assistantEntryId;
          setLive({ id: activeId, runId: e.data.runId, content: '', thought: '', missing: false });
          void recent(false);
        } else if (e.event === 'run.delta') {
          const { assistantEntryId: id, runId, messages } = e.data;
          if (closedIds.has(id) || (activeId && activeId !== id)) return;
          const { delta, snapshot } = messages[0];
          setLive((prior) => {
            const prev = prior?.id === id ? prior : { id, runId, content: '', thought: '', missing: true };
            return {
              ...prev,
              content: snapshot ? snapshot.content : prev.content + (delta.content ?? ''),
              thought: snapshot ? snapshot.reasoning_content : prev.thought + (delta.reasoning_content ?? ''),
              missing: !snapshot && prev.missing,
            };
          });
        } else if (e.event === 'message.deleted') {
          const { messageId, runId } = e.data;
          closedIds.add(messageId);
          setLive((prev) => (prev?.id === messageId ? null : prev));
          setPage((prev) => ({
            ...prev,
            items: prev.items.map((r) =>
              r.id === runId ? { ...r, messages: r.messages.filter((m) => m.id !== messageId) } : r
            ),
          }));
        } else {
          closedIds.add(e.data.assistantEntryId);
          if (!activeId || activeId === e.data.assistantEntryId) void recent(false);
        }
      }
    );
    refreshRef.current = () => {
      if (!activeId) void recent(false);
    };
    if (online) void recent(true);
    return () => {
      refreshRef.current = null;
      closed = true;
      off();
      pending.current?.abort();
    };
  }, [runs, events, online, attempt]);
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
  function message(m: Pick<Message, 'id' | 'content' | 'role'>, runId: string, thought?: string) {
    return (
      <article
        data-message={m.id}
        key={m.id}
        className={'sr-message ' + m.role}
        aria-label={m.role === 'user' ? '玩家' : '故事'}
      >
        {thought && <Reasoning text={thought} live={m.id === live?.id} />}
        <MessageContent styleByRole message={m} runId={runId} />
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
        {page.items.map((r) => (
          <React.Fragment key={r.id}>
            {r.messages.map((m) => message(m, r.id, m.role === 'assistant' ? m.reasoning_content : undefined))}
            {r.status === 'stopped' && <small>{r.stopReason}</small>}
          </React.Fragment>
        ))}
        {live && !page.items.some((r) => r.messages.some((m) => m.id === live.id)) && (
          <>
            {!live.missing && !live.content && !live.thought && waitingText('生成中')}
            {message({ id: live.id, role: 'assistant', content: live.content }, live.runId, live.thought)}
          </>
        )}
      </div>
    </section>
    {slots.after}
    {viewport.away && viewport.layer && createPortal(
      <button className="sr-story-latest" aria-label="回到最新" title="回到最新" onClick={viewport.jump}>↓</button>,
      viewport.layer
    )}
    </>
  );
}
