import { useNotify } from '../../components/ui/Notifications';
import { errorKey } from '../../i18n/errors.ts';
import { useRef, useState } from 'react';
import { useManagement } from '../../app/ManagementData';
import type { Session } from './types';
import { SessionSettingsDialog } from './SessionSettingsDialog';
import { updateSession, type SessionPatch } from './client';

type Props = { session: Session; disabled: boolean; onClose: () => void; onSaved: (session: Session) => void };
export function SessionConfiguration(props: Props) {
  const notify = useNotify();
  const { session } = props,
    { refreshSessions } = useManagement();
  const config = session.runtimeConfig;
  const [title, setTitle] = useState(session.title ?? '');
  const [font, setFont] = useState(config.fontSize),
    [saving, setSaving] = useState(false);
  const pending = useRef(false);
  const save = async () => {
    if (pending.current) return;
    const patch: SessionPatch = {};
    if ((title.trim() || null) !== session.title) patch.title = title.trim() || null;
    if (font !== config.fontSize) patch.runtimeConfig = { fontSize: font };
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
