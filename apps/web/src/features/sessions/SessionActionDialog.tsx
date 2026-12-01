import {useEffect, useId, useRef, useState} from 'react';
import {useMatch, useNavigate} from 'react-router-dom';
import {useTranslation} from 'react-i18next';
import {useManagement} from '../../app/ManagementData';
import {Button} from '../../components/ui/Button';
import {Field, Input} from '../../components/ui/Field';
import {Modal} from '../../components/ui/Modal';
import {useNotify} from '../../components/ui/Notifications';
import {deleteSession, updateSession} from './client';
import type {SessionSummary} from './types';

export type SessionAction = {
  kind: 'rename' | 'delete';
  session: Pick<SessionSummary, 'id' | 'title'>;
};

export function SessionActionDialog({action, onClose}: {action: SessionAction; onClose: () => void}) {
  const {t} = useTranslation('sessions');
  const {refreshSessions} = useManagement();
  const notify = useNotify(), navigate = useNavigate(), formId = useId();
  const currentId = useMatch('/sessions/:sessionId')?.params.sessionId;
  const activeSession = useRef(currentId);
  activeSession.current = currentId;
  const {session} = action;
  const deleting = action.kind === 'delete';
  const [title, setTitle] = useState(session.title ?? '');
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);
  const [busy, setBusy] = useState(false), pending = useRef(false);
  const name = title.trim();
  const canSubmit = deleting || (name.length > 0 && name !== session.title);

  async function submit() {
    if (pending.current || !canSubmit) return;
    pending.current = true;
    setBusy(true);
    try {
      if (deleting) await deleteSession(session.id);
      else await updateSession(session.id, {title: name});
      refreshSessions();
      onClose();
      if (deleting && activeSession.current === session.id) navigate('/sessions', {replace: true});
      notify({key: deleting ? 'sessions:sessionDeleted' : 'sessions:sessionRenamed'});
    } catch (error) {
      notify({error});
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return <Modal title={t(deleting ? 'deleteSession' : 'renameSession')} onClose={onClose}
    onBeforeClose={() => !pending.current} footer={<>
      <Button disabled={busy} onClick={onClose}>{t('common:cancel')}</Button>
      <Button type="submit" form={formId} variant="primary" intent={deleting ? 'danger' : 'neutral'}
        disabled={!canSubmit} loading={busy}>{t(deleting ? 'common:confirmDelete' : 'rename')}</Button>
    </>}>
    <form id={formId} onSubmit={event => {event.preventDefault(); void submit();}}>
      {deleting ? <p>{t('deleteConfirmation', {name: session.title || t('common:untitledSession')})}</p>
        : <Field label={t('title')}><Input ref={input} required value={title} disabled={busy}
            onChange={event => setTitle(event.target.value)}/></Field>}
    </form>
  </Modal>;
}
