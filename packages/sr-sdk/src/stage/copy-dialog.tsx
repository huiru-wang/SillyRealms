import React from 'react';
import { useTranslation } from 'react-i18next';
import type { TurnPanel } from './turn-actions';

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
    <header><div><h2 id={titleId}>{t('turn.manual')}</h2></div><button type="button" aria-label={t('turn.close')} onClick={close}>×</button></header>
    <div className="sr-turn-dialog-body"><textarea aria-label={t('turn.body')} ref={field} readOnly value={panel.text}/><p>{t('turn.selectCopy')}</p></div>
  </dialog>;
}
