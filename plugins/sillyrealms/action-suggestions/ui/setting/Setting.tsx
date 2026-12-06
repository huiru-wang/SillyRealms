import React from 'react';
import { usePluginKV } from '@sillyrealms/sdk';
import defaults from '../../defaults.json';

const counts = [1, 2, 3, 4];
const styles = `
  .suggestion-settings {
    max-inline-size: 44rem;
    padding: var(--space-1);
    color: var(--text);
    font: var(--font-14)/var(--line-body) var(--font-ui);
  }
  .suggestion-settings *, .suggestion-settings { box-sizing: border-box; }
  .suggestion-limit {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2) var(--space-4);
  }
  .suggestion-counts {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    inline-size: min(100%, 13rem);
    padding: var(--space-1);
    border-radius: var(--radius-control);
    background: var(--surface-hover);
  }
  .suggestion-counts label { position: relative; padding-inline: 0; }
  .suggestion-counts input {
    position: absolute;
    inline-size: 1px;
    block-size: 1px;
    opacity: 0;
  }
  .suggestion-counts label:has(input:focus-visible) {
    outline: 2px solid var(--focus);
    outline-offset: -2px;
  }
  .suggestion-counts input:checked + span { text-decoration: underline; text-underline-offset: 0.2em; }
  .suggestion-example { display: grid; gap: var(--space-3); margin-block-start: var(--space-5); }
  .suggestion-example h2 { font-size: var(--font-14); margin: 0; }
  .suggestion-example p { margin: var(--space-1) 0 0; }

  .suggestion-fields { display: grid; gap: var(--space-2); margin: 0; padding-inline-start: 2em; }
  .suggestion-fields li::marker { color: var(--text-secondary); font-variant-numeric: tabular-nums; }
  .suggestion-fields input { box-sizing: border-box; inline-size: 100%; min-inline-size: 0; }
  .suggestion-example-actions { display: flex; flex-wrap: wrap; gap: var(--space-2); }
`;

export default function Setting() {
  const [limit, setLimit] = usePluginKV<number | null>('maxItems', null);
  const group = React.useId();
  const normalized = limit === 5 ? 4 : limit;
  const current = typeof normalized === 'number' && counts.includes(normalized) ? normalized : defaults.maxItems;
  const key = 'formatExample.' + current;
  const factory: string[] = defaults[key];
  const [saved, setSaved] = usePluginKV<string[] | null>(key, null);
  const [drafts, setDrafts] = React.useState<Record<number, string[]>>({});
  const ready = limit !== null && saved !== null;
  const stored = Array.isArray(saved) && saved.every(item => typeof item === 'string') ? saved : [];
  const rows = drafts[current] ?? stored;
  const lines = rows.map(line => line.trim()).filter(Boolean);
  const changed = JSON.stringify(lines) !== JSON.stringify(stored);
  const canReset = drafts[current] !== undefined || JSON.stringify(stored) !== JSON.stringify(factory);

  function edit(index: number, value: string) {
    const next = Array.from({length: current}, (_, i) => i === index ? value : rows[i] ?? '');
    setDrafts(previous => ({...previous, [current]: next}));
  }

  function save(value: string[]) {
    setSaved(value);
    setDrafts(previous => {
      const next = {...previous};
      delete next[current];
      return next;
    });
  }

  return <section className="suggestion-settings" aria-label="行动建议设置">
    <style>{styles}</style>
    <div className="suggestion-limit" role="radiogroup" aria-labelledby={group}>
      <span id={group}>每轮建议上限</span>
      <div className="suggestion-counts">
        {counts.map(count => (
          <label key={count} className="sr-button" data-size="compact"
            data-variant={current === count ? 'primary' : 'ghost'}>
            <input type="radio" name={group} value={count} checked={current === count} disabled={limit === null}
              onChange={() => setLimit(count)}/>
            <span>{count}</span>
          </label>
        ))}
      </div>
    </div>
    <div className="suggestion-example" role="group" aria-labelledby={group + '-example'} aria-describedby={group + '-hint'}>
      <header>
        <h2 id={group + '-example'}>默认行动建议</h2>
        <p className="sr-field-description" id={group + '-hint'}>当最近一条助手消息缺少行动建议时，本组内容会补到发给模型的历史消息末尾。</p>
      </header>
      <ol className="suggestion-fields">
        {counts.slice(0, current).map((number, index) => (
          <li key={number}>
            <input className="sr-input" type="text" aria-label={'默认行动建议 ' + number}
              disabled={!ready} value={rows[index] ?? ''} onChange={event => edit(index, event.target.value)}/>
          </li>
        ))}
      </ol>
      <div className="suggestion-example-actions">
        <button type="button" className="sr-button" data-size="compact" data-variant="primary"
          disabled={!ready || !changed || !lines.length} onClick={() => save(lines)}>保存建议</button>
        <button type="button" className="sr-button" data-size="compact" data-variant="ghost"
          disabled={!ready || !canReset} onClick={() => save(factory)}>恢复本组默认</button>
      </div>
    </div>
  </section>;
}
