import {useRef, useState} from 'react';
import {useTranslation} from 'react-i18next';
import {Button} from './Button.js';
import {Modal} from './Modal.js';
import {errorMessage} from '../../i18n/errors.js';

export type DeleteConfirmation = {
  title: string;
  message: string;
  onConfirm: () => Promise<void>;
};

export function ConfirmDeleteDialog({title, message, onConfirm, onClose}: DeleteConfirmation & {onClose: () => void}) {
  const {t} = useTranslation('common');
  const [failure,setFailure] = useState('');
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);

  async function confirm() {
    if (locked.current) return;
    locked.current = true;
    setFailure('');
    setBusy(true);
    try {
      await onConfirm();
      onClose();
    } catch (error) {
      setFailure(errorMessage(error));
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
      {failure && <p className="sr-field-error" role="alert">{failure}</p>}
    </Modal>;
}
