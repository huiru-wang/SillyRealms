import React from 'react';
import {StoryRunAsideToggle} from './story-run-aside.js';
import {StoryAfterToggle} from './story-after.js';
import { useTranslation } from 'react-i18next';
import type {RunView as Run} from '@sillyrealms/contracts/session-events';

export type TurnPanel =
  | { kind: 'copy'; text: string }
  | { kind: 'recovery'; text: string }
  | { kind: 'regenerate'; confirm: () => void };

// Sandboxed stages can support a user-initiated copy event even without the async clipboard API.
function copyWithEvent(text: string) {
  let written = false;
  function onCopy(event: ClipboardEvent) {
    if (!event.clipboardData) return;
    event.clipboardData.setData('text/plain', text);
    event.preventDefault();
    written = true;
  }
  document.addEventListener('copy', onCopy);
  try {
    return document.execCommand('copy') && written;
  } catch {
    return false;
  } finally {
    document.removeEventListener('copy', onCopy);
  }
}

export function TurnActions({ run, latest, open, regenerate, disabled }: {
  latest: boolean;
  regenerate?: () => void; disabled: boolean;
  run: Extract<Run, { finishedAt: number }>;
  open: (panel: TurnPanel) => void;
}) {
  const { t } = useTranslation('stage');
  const [copied, setCopied] = React.useState(false);
  const timer = React.useRef<ReturnType<typeof setTimeout>>(undefined);
  React.useEffect(() => () => clearTimeout(timer.current), []);
  const hasText = run.messages.some(message => message.role === 'assistant' && message.content.trim());
  async function copy(trigger: HTMLButtonElement) {
    const text = run.messages.filter(message => message.role === 'assistant' && message.content.trim())
      .map(message => message.content).join('\n\n');
    if (!copyWithEvent(text)) {
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        if (trigger.isConnected) open({ kind: 'copy', text });
        return;
      }
    }
    if (!trigger.isConnected) return;
    clearTimeout(timer.current);
    setCopied(true);
    timer.current = setTimeout(() => setCopied(false), 1500);
  }
  return <div className="sr-turn-actions" role="group" aria-label={t('turn.actions')}>
    <button type="button" aria-label={t('turn.copy')} title={t(hasText ? 'turn.copy' : 'turn.noText')}
      disabled={!hasText} onClick={event => void copy(event.currentTarget)}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="13" height="13" rx="2"/><path d="M16 5V4a1 1 0 0 0-1-1H5a2 2 0 0 0-2 2v10a1 1 0 0 0 1 1h1"/></svg>
    </button>
    {regenerate&&<button type="button" aria-label={t('turn.regenerate')} title={t('turn.regenerate')} disabled={disabled}
      onClick={()=>run.tools.length?open({kind:'regenerate',confirm:regenerate}):regenerate()}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8m0-5v5h5"/></svg>
    </button>}
    {latest&&<><StoryAfterToggle/><StoryRunAsideToggle/></>}
    <span role="status">{copied ? t('turn.copied') : ''}</span>
  </div>;
}
