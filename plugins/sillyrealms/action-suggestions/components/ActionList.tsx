import React from 'react';
import { SR, useSRPlugin, useSRSession } from '@sillyrealms/sdk';

const styles = `/* The story.after slot shares the story scroll container. */
.sr-action-suggestions {
  box-sizing: border-box; width: min(100% - 48px, 740px); margin: 16px auto 0;
  container: sr-actions / inline-size;
  color: var(--reading-text, var(--sr-story-text, CanvasText));
  font-family: var(--font-ui, system-ui, sans-serif); font-size: var(--control-font, 14px); line-height: 1.6;
}
.sr-action-suggestions-items { display: flex; flex-wrap: wrap; align-items: flex-start; gap: var(--space-2, 8px); min-width: 0; }
.sr-action-suggestions .sr-action-suggestion {
  pointer-events: auto; appearance: none; box-sizing: border-box; min-width: 0; max-width: 100%; min-height: var(--control-height, 36px);
  margin: 0; padding: var(--space-1, 4px) var(--control-padding, 12px);
  border: 1px solid color-mix(in srgb, var(--reading-border, var(--sr-story-line, GrayText)) 55%, transparent);
  border-radius: var(--radius-control, 8px);
  color: inherit; background: color-mix(in srgb, var(--reading-surface, Canvas) 88%, transparent); backdrop-filter: blur(8px);
  font: inherit; text-align: start; white-space: normal; overflow-wrap: anywhere; cursor: pointer;
  box-shadow: 0 2px 8px color-mix(in srgb, var(--shadow-color, var(--reading-border, GrayText)) 25%, transparent);
  transition: border-color var(--motion-fast, 130ms) ease, background-color var(--motion-fast, 130ms) ease, box-shadow var(--motion-fast, 130ms) ease;
}
.sr-action-suggestions .sr-action-suggestion:not(:disabled):active {
  background: color-mix(in srgb, var(--accent, var(--sr-story-accent, Highlight)) 6%, var(--reading-surface, var(--sr-story-surface, Canvas)));
  box-shadow: none;
}
.sr-action-suggestions .sr-action-suggestion:disabled { opacity: .5; cursor: default; box-shadow: none; }
.sr-action-suggestions .sr-action-suggestion:focus-visible { outline: 2px solid var(--focus, var(--sr-story-focus, Highlight)); outline-offset: 3px; }
@media (hover: hover) {
  .sr-action-suggestions .sr-action-suggestion:not(:disabled):not(:active):hover {
    border-color: var(--reading-border, var(--sr-story-line, GrayText));
    background: color-mix(in srgb, var(--accent, var(--sr-story-accent, Highlight)) 3%, var(--reading-surface, var(--sr-story-surface, Canvas)));
  }
}
@media (max-width: 600px) { .sr-action-suggestions { width: calc(100% - 28px); } }
@container sr-actions (max-width: 600px) {
  .sr-action-suggestions-items { flex-direction: column; }
  .sr-action-suggestions .sr-action-suggestion { width: 100%; }
}
@media (prefers-reduced-motion: reduce) {
  .sr-action-suggestions .sr-action-suggestion { transition: none; }
}
`;
export default function ActionList() {

  const { status, latestRunId, setDraft, events } = useSRSession();
  const [settlement, refresh] = React.useReducer((value: number) => value + 1, 0);
  // Regeneration can settle in the same render batch with the same logical Run ID.
  React.useEffect(() => events.subscribe(['run.completed', 'run.stopped'], refresh), [events]);
  React.useEffect(() => events.subscribe(['plugin.runData.committed'], event => {
    if (event.data.pluginId === 'sillyrealms/action-suggestions' && event.data.runId === latestRunId) refresh();
  }), [events, latestRunId]);
  if (status !== 'idle' || latestRunId === null) return null;
  return <SavedActions key={latestRunId + '/' + settlement} runId={latestRunId} setDraft={setDraft} />;
}

function SavedActions({ runId, setDraft }: {
  runId: string;
  setDraft: ReturnType<typeof useSRSession>['setDraft'];
}) {
  const { runData } = useSRPlugin();
  const [items, setItems] = React.useState<string[]>([]);
  const [loadError, setLoadError] = React.useState('');
  const [error, setError] = React.useState('');
  const [attempt, setAttempt] = React.useState(0);
  React.useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const record = await runData.getRecord(runId, { signal: controller.signal });
        if (controller.signal.aborted) return;
        if (record === null) return;
        const data = record.data;
        if (record.dataVersion !== 1 || !data || typeof data !== 'object' ||
            Array.isArray(data) || !Array.isArray(data.items) ||
            !data.items.every((item): item is string => typeof item === 'string' && !!item.trim())) {
          throw Error('无法读取此轮的行动建议');
        }
        setItems(data.items);
      } catch (reason) {
        if (!controller.signal.aborted) setLoadError(reason instanceof Error ? reason.message : '行动建议读取失败');
      }
    }
    void load();
    return () => controller.abort();
  }, [runData, runId, attempt]);
  if (loadError) return (
    <div className="sr-action-suggestions">
      <style>{styles}</style>
      <SR.ErrorNotification message={loadError}/>
      <button className="sr-action-suggestion" type="button" onClick={() => {
        setLoadError('');
        setAttempt(n => n + 1);
      }}>重新读取行动建议</button>
    </div>
  );
  if (!items.length) return null;
  return (
    <div className="sr-action-suggestions" role="group" aria-label="行动建议">
      <style>{styles}</style>
      <div className="sr-action-suggestions-items">
        {items.map((item, i) => (
          <button type="button" className="sr-action-suggestion" key={i}
            onPointerDown={event => {
              const focused = event.currentTarget.ownerDocument.activeElement;
              if (event.button === 0 && focused instanceof HTMLElement && focused.isContentEditable) {
                event.preventDefault();
              }
            }}
            onClick={async () => {
              try {
                const result = await setDraft(item);
                setError(result.ok ? '' : result.reason);
              } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
            }}>
            {item}
          </button>
        ))}
      </div>
      {error && <SR.ErrorNotification message={error}/>}
    </div>
  );
}
