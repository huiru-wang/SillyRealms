// Card component IDs are identifiers and their files live under components/.
// Keep both names outside those namespaces without changing the card format.
export const stateNotice = {id:'world-engine.state-notice',path:'world-engine/StateNotice.tsx'};

export const stateNoticeSource = `
import {useLayoutEffect, useState} from 'react';
import {useSRLocale, useSRSession} from '@sillyrealms/sdk';

const labels = {'zh-CN':'世界状态已更新', en:'World state updated', ja:'世界の状態を更新しました'};

export default function StateNotice() {
  const {events, sessionId, latestRunId} = useSRSession();
  const locale = useSRLocale();
  const [phase, setPhase] = useState('hidden');

  useLayoutEffect(() => {
    let timer;
    let version = 0;
    function hide() {
      clearTimeout(timer);
      setPhase('hidden');
    }
    function show() {
      if (document.hidden) return;
      clearTimeout(timer);
      setPhase('visible');
      timer = setTimeout(() => {
        if (matchMedia('(prefers-reduced-motion: reduce)').matches) return hide();
        setPhase('leaving');
        timer = setTimeout(hide, 120);
      }, 2000);
    }
    const off = events.subscribe({events:['state.changed']}, ({provider, data}) => {
      if (provider === 'platform') {
        if (data.scope === 'global' || data.scope === 'session') show();
        return;
      }
      if (provider !== 'sillyrealms/world' || data.sessionId !== sessionId ||
          data.threadId !== 'main' || !latestRunId || data.runId !== latestRunId) return;
      const payload = data.payload;
      if (payload?.scope !== 'run' || !Number.isSafeInteger(payload.version) || payload.version <= version) return;
      version = payload.version;
      show();
    });
    document.addEventListener('visibilitychange', hide);
    return () => {
      off();
      document.removeEventListener('visibilitychange', hide);
      hide();
    };
  }, [events, sessionId, latestRunId]);

  return <div style={{
    position:'absolute', pointerEvents:'none', zIndex:10,
    right:'calc(16px + env(safe-area-inset-right))',
    bottom:'calc(var(--sr-composer-inset, 0px) + 12px)', maxWidth:'calc(100% - 32px)'
  }}>
    <style>{\`
      .sr-world-state-notice {
        display:flex; align-items:center; gap:8px; padding:8px 12px;
        background:var(--sr-story-surface); color:var(--sr-story-text);
        border:1px solid var(--sr-story-line); border-radius:var(--radius-sm);
        box-shadow:var(--shadow-popover); font:13px/1.5 system-ui,sans-serif;
        overflow-wrap:anywhere;
      }
      @media (prefers-reduced-motion:no-preference) {
        .sr-world-state-notice { animation:sr-world-notice-in 160ms ease-out; }
        .sr-world-state-notice[data-leaving] { animation:none; opacity:0; transition:opacity 120ms ease-in; }
      }
      @keyframes sr-world-notice-in { from { opacity:0; transform:translateY(4px) } to { opacity:1; transform:none } }
    \`}</style>
    <div role="status" aria-atomic="true">
    {phase !== 'hidden' && <div className="sr-world-state-notice" data-leaving={phase === 'leaving' || undefined}>
      <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none"
        stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="m5 12 4 4L19 6"/>
      </svg>
      {labels[locale]}
    </div>}
    </div>
  </div>;
}
`;
