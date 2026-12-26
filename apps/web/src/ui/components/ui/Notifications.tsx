import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { AlertCircle, Check } from 'lucide-react';
import { errorMessage } from '../../i18n/errors.js';
import { listenForWindowErrors } from '../../window-errors.js';
import { ErrorReporterContext } from '../../error-notification.js';
import styles from './Notifications.module.css';

type Message = { key: string; feedback?: 'saved'|'imported'|'copied'; values?: Record<string, string | number> } | { error: unknown };
type Notice = { id: number; key: number; message: Message };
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
  const text = failed ? errorMessage(message.error) : t(message.key, message.values ?? {});
  const button = useRef<HTMLButtonElement>(null);
  const duration = failed ? 7000 : message.feedback ? {saved:2000,imported:4000,copied:1500}[message.feedback] : 3000;
  useEffect(() => {
    const node = button.current!;
    delete node.dataset.exiting;
    let remaining = duration;
    let started = 0;
    let timer: number | undefined;
    const update = () => {
      if (timer !== undefined) {
        clearTimeout(timer);
        remaining -= performance.now()-started;
        timer = undefined;
      }
      if (document.hidden || node.matches(':hover,:focus')) return;
      started = performance.now();
      timer = window.setTimeout(() => {
        if (matchMedia('(prefers-reduced-motion: reduce)').matches) { dismiss(id); return; }
        node.dataset.exiting='true';
        const exit = node.getAnimations().find(animation => animation instanceof CSSAnimation);
        if (exit) void exit.finished.then(()=>dismiss(id),()=>dismiss(id));
        else dismiss(id);
      }, remaining);
    };
    const controller = new AbortController();
    const {signal} = controller;
    for (const event of ['pointerenter','pointerleave','focus','blur']) node.addEventListener(event,update,{signal});
    document.addEventListener('visibilitychange',update,{signal});
    update();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [id, dismiss, duration]);
  return <div role={failed ? 'alert' : 'status'} className={styles.item}>
    <button ref={button} type="button" className={styles.toast+' sr-toast'} data-error={failed || undefined}
      aria-label={t('common:dismissNotification', { message: text })} onClick={() => dismiss(id)}>
      {failed ? <AlertCircle size={16} aria-hidden="true"/> : <Check size={16} aria-hidden="true"/>}
      <span>{text}</span>
    </button>
  </div>;
}

export function NotificationProvider({ children }: { children: ReactNode }) {
  const [notices, setNotices] = useState<Notice[]>([]);
  const sequence = useRef(0);
  const notify = useCallback((message: Message) => {
    const id = ++sequence.current;
    const notice = { id, key: id, message };
    setNotices(current => {
      if ('error' in message) {
        const text = errorMessage(message.error);
        const duplicate = current.findIndex(item => 'error' in item.message && errorMessage(item.message.error) === text);
        // Restart the timeout without remounting a focused alert or announcing it twice.
        if (duplicate >= 0) return current.map((item, index) => index === duplicate ? { ...item, id } : item);
      }
      // Keep visible notices for their full duration and bound bursts from renderer diagnostics.
      const queued = current.length < 32 ? current : [...current.slice(0, 3), ...current.slice(4)];
      return [...queued, notice];
    });
  }, []);
  const dismiss = useCallback((id: number) => setNotices(current => current.filter(notice => notice.id !== id)), []);
  const report = useCallback((message: string) => notify({ error: message }), [notify]);
  useEffect(() => {
    function invalid(event: Event) {
      const field = event.target;
      if (!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement || field instanceof HTMLSelectElement)) return;
      if (!field.validationMessage) return;
      event.preventDefault();
      if (field.closest('.sr-field')?.querySelector('.sr-field-error')) return;
      const label = field.labels?.[0]?.textContent?.trim() || field.getAttribute('aria-label');
      report(label ? label + ' · ' + field.validationMessage : field.validationMessage);
    }
    const onError = (event: ErrorEvent) => {
      if (event.message) notify({error: event.error ?? event.message});
    };
    const onRejection = (event: PromiseRejectionEvent) => {
      if (event.reason instanceof Error && event.reason.name === 'AbortError') return;
      notify({error: event.reason ?? 'errors:unexpected'});
    };
    const stopListening = listenForWindowErrors(onError);
    window.addEventListener('unhandledrejection', onRejection);
    document.addEventListener('invalid', invalid, true);
    return () => {
      stopListening();
      window.removeEventListener('unhandledrejection', onRejection);
      document.removeEventListener('invalid', invalid, true);
    };
  }, [notify, report]);
  return <Context.Provider value={notify}>
    <ErrorReporterContext.Provider value={report}>{children}</ErrorReporterContext.Provider>
    {createPortal(<div data-sr-theme-surface className={styles.region}>
      {notices.slice(0, 3).map(notice => <Toast key={notice.key} notice={notice} dismiss={dismiss}/>)}
    </div>, document.body)}
  </Context.Provider>;
}
