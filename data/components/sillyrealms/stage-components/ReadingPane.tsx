import React from 'react';

const styles = `
.sr-reading-pane {
  position: relative; height: 100%; min-height: 0; min-width: 0;
  color: var(--sr-story-text, CanvasText); background: var(--sr-story-bg, Canvas);
}
.sr-reading-scroll {
  height: 100%; overflow: auto; overscroll-behavior-y: contain; overflow-anchor: none;
  scrollbar-width: thin; scrollbar-color: color-mix(in srgb, currentColor 25%, transparent) transparent;
}
.sr-reading-flow { padding-bottom: calc(var(--sr-composer-inset, 0px) + var(--space-6, 24px)); }
.sr-jump {
  position: absolute; bottom: calc(var(--sr-composer-inset, 0px) + 8px); right: 16px;
  width: 36px; height: 36px; border-radius: 50%; border: 1px solid var(--sr-story-line, GrayText);
  color: inherit; background: var(--sr-story-surface, Canvas); cursor: pointer;
}
`;

export default function ReadingPane({ children }: { children: React.ReactNode }) {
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
    <div className="sr-reading-pane">
      <style>{styles}</style>
      <div className="sr-reading-scroll" ref={viewport} onScroll={(event) => {
        const el = event.currentTarget;
        following.current = el.scrollHeight - el.clientHeight - el.scrollTop < 48;
        setAway(!following.current);
      }}>
        <div className="sr-reading-flow" ref={flow}>{children}</div>
      </div>
      {away && <button type="button" className="sr-jump" aria-label="回到最新" title="回到最新" onClick={jump}>↓</button>}
    </div>
  );
}
