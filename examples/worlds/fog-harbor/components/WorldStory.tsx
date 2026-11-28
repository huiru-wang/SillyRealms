import React from 'react';
import { SR, useSRSession, type Message, type RunPage } from '@sillyrealms/sdk';

import LoadingText from './LoadingText';

const styles = `.sr-story {
  --_story-bg: var(--sr-story-bg, #faf9fc);
  --_story-surface: var(--sr-story-surface, #ffffff);
  --_story-text: var(--sr-story-text, #292734);
  --_story-muted: var(--sr-story-muted, #777382);
  --_story-line: var(--sr-story-line, #e6e3eb);
  --_story-accent: var(--sr-story-accent, #73629b);
  --_story-focus: var(--sr-story-focus, #8b76b6);
  --_story-danger: var(--sr-story-danger, #a33e52);
  --_story-speech: var(--sr-story-speech, #a65b00);
  --_story-overlay: calc(var(--sr-composer-inset, 0px) + var(--sr-actions-inset, 0px));
  --_story-reading-bottom-space: calc(var(--_story-overlay) + var(--space-6, 24px));
  box-sizing: border-box;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  display: flex;
  overflow: hidden;
  position: relative;
  isolation: isolate;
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
  --_story-speech: var(--sr-story-speech, #efb05d);
}
.sr-story .sr-chat-messages {
  flex: 1; min-height: 0; min-width: 0; overflow: auto; overscroll-behavior-y: contain;
  padding: 18px 24px var(--_story-reading-bottom-space); display: flex; flex-direction: column; align-items: center; gap: 32px;
  scroll-padding-bottom: var(--_story-reading-bottom-space);
  overflow-anchor: none; scroll-behavior: auto; scrollbar-width: thin;
  scrollbar-color: color-mix(in srgb, var(--_story-muted) 30%, transparent) transparent;
  outline: none;
}
.sr-story .sr-message {
  width: 100%; max-width: 740px; min-width: 0; flex: none; display: block; margin: 0;
  padding: 0; color: var(--_story-text); text-align: start;
  border: 0; border-radius: 0; background: transparent; box-shadow: none;
}
.sr-story .sr-message.user {
  width: fit-content; max-width: min(82%, 580px); align-self: flex-end;
  /* Align to the reading column's right edge, including on very wide stages. */
  margin-inline-end: max(0px, calc((100% - 740px) / 2)); padding: 8px 16px;
  border-radius: 24px;
  background: color-mix(in srgb, var(--_story-accent) 14%, var(--_story-surface));
}
.sr-story .sr-reasoning { margin: 0 0 12px; min-width: 0; }
.sr-story .sr-reasoning summary {
  box-sizing: border-box; display: flex; align-items: center; gap: 6px; width: fit-content;
  min-height: var(--touch-target, 40px); padding: 8px 0; color: var(--_story-muted);
  font-size: 13px; line-height: 24px; cursor: pointer; list-style: none;
}
.sr-story .sr-reasoning summary::-webkit-details-marker { display: none; }
.sr-story .sr-reasoning summary::after {
  content: ''; width: 6px; height: 6px; border: solid currentColor; border-width: 1.5px 1.5px 0 0;
  transform: rotate(45deg);
}
.sr-story .sr-reasoning[open] > summary::after { transform: rotate(135deg); }
.sr-story .sr-reasoning-content { box-sizing: border-box; height: 192px; overflow: auto; overscroll-behavior: contain; scrollbar-width: thin; scrollbar-gutter: stable; padding: 12px 16px; border: 1px solid var(--_story-line); border-radius: 12px; background: var(--_story-surface); color: var(--_story-muted); font-size: 13px; line-height: 1.7; white-space: pre-wrap; overflow-wrap: anywhere; }
.sr-jump{position:absolute;bottom:calc(var(--_story-overlay) + 8px);right:16px;border-radius:50%;width:36px;height:36px;color:inherit;background:var(--_story-surface);border:1px solid var(--_story-line)}
@media(max-width:600px){.sr-story .sr-chat-messages{padding-inline:14px;gap:20px}}
`;

type Live = { id: string; runId: string; content: string; thought: string; missing: boolean };
const emptyPage: RunPage = { items: [], nextCursor: null, hasMore: false, tipEntryId: null, activeRunId: null };
export default function WorldStory() {
  const { runs, events, status } = useSRSession();
  const [page, setPage] = React.useState(emptyPage),
    [live, setLive] = React.useState<Live | null>(null);
  const [error, setError] = React.useState(''),
    [attempt, retry] = React.useState(0),
    [loading, setLoading] = React.useState(false);
  const pending = React.useRef<AbortController | null>(null),
    list = React.useRef<HTMLDivElement>(null);
  const [away, setAway] = React.useState(false);
  const lastScrollTop = React.useRef(0);
  const pinned = React.useRef(true),
    anchor = React.useRef<{ id: string; offset: number } | null>(null);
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
        if (!ac.signal.aborted) setError(String(reason));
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
      if (!ac.signal.aborted) setError(String(reason));
    } finally {
      if (!ac.signal.aborted) setLoading(false);
    }
  }
  React.useLayoutEffect(() => {
    const el = list.current;
    if (!el) return;
    if (anchor.current) {
      const item = el.querySelector<HTMLElement>('[data-message="' + CSS.escape(anchor.current.id) + '"]');
      if (item) el.scrollTop += item.getBoundingClientRect().top - anchor.current.offset;
      anchor.current = null;
    } else if (pinned.current) el.scrollTop = el.scrollHeight;
    lastScrollTop.current = el.scrollTop;
  }, [page, live]);
  React.useLayoutEffect(() => {
    const el = list.current;
    if (!el) return;
    // The content box changes when floating controls change the scrollable tail.
    const observer = new ResizeObserver(() => {
      if (pinned.current) {
        el.scrollTop = el.scrollHeight;
        lastScrollTop.current = el.scrollTop;
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  function message(m: Pick<Message, 'id' | 'content' | 'role'>, runId: string, thought?: string) {
    return (
      <article
        data-message={m.id}
        key={m.id}
        className={'sr-message ' + m.role}
        aria-label={m.role === 'user' ? '玩家' : '故事'}
      >
        {thought && (
          <details className="sr-reasoning">
            <summary>{m.id === live?.id ? '思考中' : '思考完成'}</summary>
            <div tabIndex={0} className="sr-reasoning-content">
              {thought}
            </div>
          </details>
        )}
        <SR.MessageBody message={m} runId={runId} />
      </article>
    );
  }
  return (
    <section className="sr-story">
      <style>{styles}</style>
      <div
        className="sr-chat-messages"
        ref={list}
        onScroll={() => {
          const el = list.current!;
          if (el.scrollHeight - el.clientHeight - el.scrollTop < 48) pinned.current = true;
          else if (el.scrollTop < lastScrollTop.current) pinned.current = false;
          lastScrollTop.current = el.scrollTop;
          setAway(!pinned.current);
        }}
      >
        {loading && !page.items.length && <LoadingText text="读取轮次…" />}
        {page.hasMore && (
          <button disabled={loading || !online} onClick={() => void earlier()}>
            更早的轮次
          </button>
        )}
        {error && <button onClick={() => retry((n) => n + 1)}>{error} · 重试</button>}
        {page.items.map((r) => (
          <React.Fragment key={r.id}>
            {r.messages.map((m) => message(m, r.id, m.role === 'assistant' ? m.reasoning_content : undefined))}
            {r.status === 'stopped' && <small>{r.stopReason}</small>}
          </React.Fragment>
        ))}
        {live && !page.items.some((r) => r.messages.some((m) => m.id === live.id)) && (
          <>
            {live.missing ? (
              <small>已接入正在生成的回复，等待完整正文。</small>
            ) : (
              !live.content && !live.thought && <LoadingText text="生成中" />
            )}
            {message({ id: live.id, role: 'assistant', content: live.content }, live.runId, live.thought)}
          </>
        )}
      </div>
      {away && (
        <button
          className="sr-jump"
          aria-label="回到最新"
          title="回到最新"
          onClick={() => {
            const el = list.current;
            if (el) {
              pinned.current = true;
              el.scrollTop = el.scrollHeight;
              setAway(false);
            }
          }}
        >
          ↓
        </button>
      )}
    </section>
  );
}
