import React from 'react';
import {usePresence} from '../ui/components/ui/usePresence.js';
import { useTranslation } from 'react-i18next';
import type { TurnPanel } from './turn-actions.js';

export function TurnDialog({ panel, close }: { panel: TurnPanel; close: () => void }) {
  const { t } = useTranslation('stage');
  const ref = React.useRef<HTMLDialogElement>(null);
  const titleId = React.useId();
  const [closing, dismiss] = React.useState(false);
  const visible = usePresence(ref, closing ? null : true);
  const requestClose = () => dismiss(true);
  React.useLayoutEffect(() => {
    if (!visible) close();
  }, [visible, close]);
  React.useLayoutEffect(() => {
    const dialog = ref.current!;
    if (!dialog.open) dialog.showModal();
  }, []);
  return <dialog ref={ref} inert={closing} className="sr-turn-dialog" data-panel={panel.kind} aria-labelledby={titleId}
    onCancel={event => { event.preventDefault(); requestClose(); }}
    onClick={event => {
      if (event.target !== event.currentTarget) return;
      const rect = event.currentTarget.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) requestClose();
    }}>
    <header><div><h2 id={titleId} tabIndex={-1}>{t(panel.kind==='regenerate'?'turn.regenerate':panel.kind==='recovery'?'turn.retrieve':'turn.manual')}</h2></div><button type="button" aria-label={t('turn.close')} onClick={requestClose}>×</button></header>
    {panel.kind==='regenerate'?<div className="sr-turn-dialog-body">
      <p>{t('turn.regenerateConfirmation')}</p>
      <footer><button type="button" onClick={requestClose}>{t('common:cancel')}</button>
        <button type="button" onClick={()=>{close();panel.confirm();}}>{t('turn.regenerate')}</button></footer>
    </div>:<div className="sr-turn-dialog-body"><textarea aria-label={t('turn.body')} onFocus={event=>event.currentTarget.select()} readOnly value={panel.text}/><p>{t('turn.selectCopy')}</p></div>}
  </dialog>;
}
