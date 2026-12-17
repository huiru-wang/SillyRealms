import { useNotify } from '../../components/ui/Notifications';
import { errorKey } from '../../i18n/errors.ts';
import { useTranslation } from 'react-i18next';
import { useRef, useState } from 'react';
import { useManagement } from '../../app/ManagementData';
import type { Session } from './types';
import { SessionSettingsDialog } from './SessionSettingsDialog';
import { updateSession, type SessionPatch } from './client';

type Props = { session: Session; disabled: boolean; onClose: () => void; onSaved: (session: Session) => void };
export function SessionConfiguration(props: Props) {
  const notify = useNotify();
  useTranslation();
  const { session } = props,
    { refreshSessions } = useManagement();
  const config = session.runtimeConfig;
  const [agentId, setAgentId] = useState(config.agentId);
  const [title, setTitle] = useState(session.title ?? '');
  const [font, setFont] = useState(config.fontSize),
    [saving, setSaving] = useState(false);
  const pending = useRef(false);
  const save = async () => {
    if (pending.current) return;
    const patch: SessionPatch = {};
    const changes: Partial<Session['runtimeConfig']> = {};
    if ((title.trim() || null) !== session.title) patch.title = title.trim() || null;
    if (agentId !== config.agentId) {
      changes.agentId = agentId;
      patch.expectedAgentId = config.agentId;
    }
    if (font !== config.fontSize) changes.fontSize = font;
    if (Object.keys(changes).length) patch.runtimeConfig = changes;
    if (Object.keys(patch).length && props.disabled) {
      notify({ error: 'sessions:waitToConfigure' });
      return;
    }
    pending.current = true;
    setSaving(true);
    try {
      if (Object.keys(patch).length) {
        const updated = await updateSession(session.id, patch);
        props.onSaved(updated);
        refreshSessions();
      }
      props.onClose();
    } catch (reason) {
      notify({ error: errorKey(reason, 'sessions:settingsSaveFailed') });
    } finally {
      pending.current = false;
      setSaving(false);
    }
  };
  return (
    <SessionSettingsDialog
      title={title}
      agentId={agentId}
      onAgentChange={setAgentId}
      fontSize={font}
      saving={saving}
      disabled={saving || props.disabled}
      canSave={!saving && !props.disabled}
      onTitleChange={setTitle}
      onFontSizeChange={setFont}
      onCancel={() => {
        if (pending.current) return;
        props.onClose();
      }}
      onSave={() => void save()}
    />
  );
}
