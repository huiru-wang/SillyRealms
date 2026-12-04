import {useRef, useState} from 'react';
import {useTranslation} from 'react-i18next';
import {Button} from './Button';
import {Modal} from './Modal';
import {useNotify} from './Notifications';

export type DeleteConfirmation = {
  title: string;
  message: string;
  onConfirm: () => Promise<void>;
};

export function ConfirmDeleteDialog({title, message, onConfirm, onClose}: DeleteConfirmation & {onClose: () => void}) {
  const {t} = useTranslation('common');
  const notify = useNotify();
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);

  async function confirm() {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    try {
      await onConfirm();
      onClose();
    } catch (error) {
      notify({error});
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  return <Modal title={title} onClose={onClose} onBeforeClose={() => {
      if (locked.current) return false;
      locked.current = true;
      return true;
    }}
      footer={<>
        <Button disabled={busy} onClick={onClose}>{t('cancel')}</Button>
        <Button variant="primary" intent="danger" loading={busy} onClick={() => void confirm()}>{t('confirmDelete')}</Button>
      </>}>
      <p>{message}</p>
    </Modal>;
}
