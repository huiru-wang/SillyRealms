import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { AlertCircle, Check } from 'lucide-react';
import { errorMessage } from '../../i18n/errors';
import styles from './Notifications.module.css';

type Message = { key: string; values?: Record<string, string | number> } | { error: unknown };
type Notice = { id: number; message: Message };
const Context = createContext<((message: Message) => void) | null>(null);

export function useNotify() {
  const notify = useContext(Context);
  if (!notify) throw Error('Missing NotificationProvider');
  return notify;
}

function Toast({ notice, dismiss }: { notice: Notice; dismiss: (id: number) => void }) {
  const { t } = useTranslation();
  const { id, message } = notice;
  const failed = 'error' in message;
  useEffect(() => {
    const timer = window.setTimeout(() => dismiss(id), failed ? 7000 : 3200);
    return () => window.clearTimeout(timer);
  }, [id, failed, dismiss]);
  return <div className={styles.toast} data-error={failed || undefined}>
    {failed ? <AlertCircle size={16} aria-hidden="true"/> : <Check size={16} aria-hidden="true"/>}
    <span>{'error' in message ? errorMessage(message.error) : t(message.key, message.values ?? {})}</span>
  </div>;
}

export function NotificationProvider({ children }: { children: ReactNode }) {
  const [notices, setNotices] = useState<Notice[]>([]);
  const sequence = useRef(0);
  const notify = useCallback((message: Message) => {
    const notice = { id: ++sequence.current, message };
    setNotices(current => [...current.slice(-2), notice]);
  }, []);
  const dismiss = useCallback((id: number) => setNotices(current => current.filter(notice => notice.id !== id)), []);
  return <Context.Provider value={notify}>
    {children}
    {createPortal(<div className={styles.region} role="status" aria-atomic="false" aria-relevant="additions">
      {notices.map(notice => <Toast key={notice.id} notice={notice} dismiss={dismiss}/>)}
    </div>, document.body)}
  </Context.Provider>;
}
