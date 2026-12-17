import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/ui/Button';
import { Textarea } from '../../components/ui/Field';
import { Select } from '../../components/ui/Select';
import { ErrorNotice } from '../../app/ui';
import { usePagedResource } from '../../data';
import type { SessionSummary } from '../sessions/types';
import { preview, type Preview, type Definition } from './client';
import styles from './Presets.module.css';

export function PresetPreview({ definition }: { definition: Definition }) {
  const { t } = useTranslation('presets');
  const [open, setOpen] = useState(false);
  return (
    <section>
      <Button aria-expanded={open} onClick={() => setOpen(!open)}>
        {t('preview')}
      </Button>
      {open && <PreviewPane definition={definition} />}
    </section>
  );
}

function PreviewPane({ definition }: { definition: Definition }) {
  const { t } = useTranslation('presets');
  const sessions = usePagedResource<SessionSummary>('v1/sessions?limit=50', 0, true);
  const [session, setSession] = useState(''),
    [input, setInput] = useState('');
  const [result, setResult] = useState<Preview>(),
    [error, setError] = useState<unknown>();
  const [pending, setPending] = useState(false);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => {
    setResult(undefined);
    setError(undefined);
    setPending(false);
    return () => controller.current?.abort();
  }, [definition, session, input]);
  async function submit() {
    controller.current?.abort();
    const next = new AbortController();
    controller.current = next;
    setError(undefined);
    setResult(undefined);
    setPending(true);
    try {
      const value = await preview(definition, session, input, next.signal);
      if (!next.signal.aborted) setResult(value);
    } catch (e) {
      if (!next.signal.aborted) setError(e);
    } finally {
      if (!next.signal.aborted) setPending(false);
    }
  }
  return (
    <div className={styles.stack}>
      <Select value={session} aria-label={t('session')} searchable onChange={(e) => setSession(e.target.value)}>
        <option disabled value="">
          {t('session')}
        </option>
        {sessions.page?.items.map((item) => (
          <option key={item.id} value={item.id}>
            {item.title || item.worldName} · {item.worldName} · {item.id}
          </option>
        ))}
      </Select>
      {sessions.error && <ErrorNotice message={sessions.error} onRetry={sessions.reload} />}
      <Textarea
        aria-label={t('sample')}
        placeholder={t('sample')}
        value={input}
        onChange={(e) => setInput(e.target.value)}
      />
      <Button disabled={!session || !input.trim()} loading={pending} onClick={submit}>
        {t('render')}
      </Button>
      {!!error && <ErrorNotice message={error} />}
      {result && (
        <div aria-live="polite">
          {result.needsSummary && <p>{t('limit')}</p>}
          {result.groups.map((group) => (
            <details key={group.name} className={styles.group}>
              <summary>
                {t(group.name)} · {group.tokens} tokens
              </summary>
              {group.messages.map((message, index) => (
                <pre key={index}>
                  <strong>{message.role}</strong>
                  {'\n'}
                  {message.content}
                </pre>
              ))}
              {!group.messages.length && <small>{t('none')}</small>}
            </details>
          ))}
          <p>
            {t('toolTokens')} {result.toolTokens} · {t('total')} {result.totalTokens} · {t('left')}{' '}
            {result.remainingTokens}
          </p>
        </div>
      )}
    </div>
  );
}
