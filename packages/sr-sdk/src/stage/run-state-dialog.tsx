import React from 'react';
import { useTranslation } from 'react-i18next';
import type { Field, Value } from '../stage-contract';
import { useSRSession, useSRStateAPI } from './context';
import type { TurnPanel } from './turn-actions';

function StateField({ name, value, root = false }: { name: string; value?: Value; root?: boolean }) {
  const { t } = useTranslation('stage');
  const [open, setOpen] = React.useState(false);
  const entries = value !== null && typeof value === 'object' ? Object.entries(value) : [];
  if (root || entries.length > 0) {
    return <details className="sr-state-group" open={open} onToggle={event => setOpen(event.currentTarget.open)}>
      <summary><span>{name}</span>
        {root && !open && entries.length > 0 && !Array.isArray(value) &&
          <small className="sr-state-preview" aria-hidden="true">{entries.slice(0, 3).map(([key]) => key).join(' · ')}</small>}
      </summary>
      {open && entries.map(([key, item]) =>
        <StateField key={key} name={Array.isArray(value) ? '[' + key + ']' : key} value={item}/>)}
      {open && !entries.length && <div className="sr-state-value">{display()}</div>}
    </details>;
  }
  function display() {
    if (value === undefined) return t('turn.missing');
    if (value === null) return t('turn.null');
    if (value === '') return t('turn.emptyText');
    if (typeof value === 'boolean') return value ? t('turn.yes') : t('turn.no');
    if (typeof value === 'object') return Array.isArray(value) ? t('turn.emptyList') : t('turn.emptyObject');
    return String(value);
  }
  return <dl className="sr-state-field"><dt>{name}</dt><dd>{display()}</dd></dl>;
}

function RunState({ runId }: { runId: string }) {
  const { t } = useTranslation('stage');
  const state = useSRStateAPI();
  const { events, status } = useSRSession();
  const online = status !== 'unknown';
  const [rows, setRows] = React.useState<Field[]>();
  const [error, setError] = React.useState(false);
  const [attempt, retry] = React.useState(0);
  React.useEffect(() => {
    let request: AbortController | undefined;
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;
    async function read() {
      request?.abort();
      const current = new AbortController();
      request = current;
      setError(false);
      try {
        const fields = await state.query({ scope: 'run', runId }, undefined, current);
        if (!current.signal.aborted) setRows(fields);
      } catch {
        if (!current.signal.aborted) setError(true);
      }
    }
    const off = events.subscribe(['state.changed'], ({ data }) => {
      if (data.scope !== 'run' || (data.runId && data.runId !== runId)) return;
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => void read(), 0);
    });
    if (online) void read();
    return () => { off(); clearTimeout(refreshTimer); request?.abort(); };
  }, [runId, state, events, online, attempt]);

  return <>
    {error ? <div role="alert">{t('turn.readFailed')} <button type="button" onClick={() => retry(n => n + 1)}>{t('turn.retry')}</button></div>
      : !online ? <p role="status">{t('turn.offline')}</p>
      : !rows ? <p role="status">{t('common.loading')}</p> : null}
    {rows?.length === 0 && <p>{t('turn.empty')}</p>}
    {rows?.map(field => <StateField key={field.path} name={field.path} value={field.value} root/>)}
  </>;
}

export function TurnDialog({ panel, close }: { panel: TurnPanel; close: () => void }) {
  const { t } = useTranslation('stage');
  const ref = React.useRef<HTMLDialogElement>(null);
  const field = React.useRef<HTMLTextAreaElement>(null);
  const titleId = React.useId();
  React.useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    if (field.current) {
      field.current.focus();
      field.current.select();
    }
    return () => {
      dialog.close();
      if (panel.trigger.isConnected) panel.trigger.focus({ preventScroll: true });
    };
  }, [panel]);
  return <dialog ref={ref} className="sr-turn-dialog" data-panel={panel.kind} aria-labelledby={titleId}
    onCancel={event => { event.preventDefault(); close(); }}
    onClick={event => {
      if (event.target !== event.currentTarget) return;
      const rect = event.currentTarget.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) close();
    }}>
    <header><div><h2 id={titleId}>{panel.kind === 'state' ? t('turn.state') : t('turn.manual')}</h2>
      {panel.kind === 'state' && <time dateTime={new Date(panel.finishedAt).toISOString()}>
        {new Date(panel.finishedAt).toLocaleString(document.documentElement.lang || undefined, {dateStyle:'medium', timeStyle:'short'})}
      </time>}</div><button type="button" aria-label={t('turn.close')} onClick={close}>×</button></header>
    <div className="sr-turn-dialog-body">{panel.kind === 'state' ? <RunState key={panel.runId} runId={panel.runId}/>
      : <><textarea aria-label={t('turn.body')} ref={field} readOnly value={panel.text}/><p>{t('turn.selectCopy')}</p></>}</div>
  </dialog>;
}
