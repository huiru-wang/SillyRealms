import {useId, useRef, useState} from 'react';
import {useMatch, useNavigate} from 'react-router-dom';
import {useTranslation} from 'react-i18next';
import {useManagement} from './ManagementData.js';
import {Button} from '../../../ui/components/ui/Button.js';
import {Field, Input} from '../../../ui/components/ui/Field.js';
import {Modal} from '../../../ui/components/ui/Modal.js';
import {useNotify} from '../../../ui/components/ui/Notifications.js';
import {deleteSession,renameWorldSession} from '../../client/world-sessions.js';


export type SessionAction = {
  kind: 'rename' | 'delete';
  session: {sessionId:string;title:string|null};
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
  const [busy, setBusy] = useState(false), pending = useRef(false);
  const name = title.trim();
  const canSubmit = deleting || (name.length > 0 && name !== session.title);

  async function submit() {
    if (pending.current || !canSubmit) return;
    pending.current = true;
    setBusy(true);
    try {
      if (deleting) await deleteSession(session.sessionId);
      else await renameWorldSession(session.sessionId, {title: name});
      refreshSessions();
      onClose();
      if (deleting && activeSession.current === session.sessionId) navigate('/worlds', {replace: true});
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
        : <Field label={t('title')}><Input required value={title} disabled={busy}
            onChange={event => setTitle(event.target.value)}/></Field>}
    </form>
  </Modal>;
}
