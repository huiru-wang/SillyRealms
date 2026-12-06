import {useLayoutEffect, useRef, useState} from 'react';
import {Mic, Square} from 'lucide-react';
import {useTranslation} from 'react-i18next';
import {currentLocale} from '../i18n/instance';
import {useNotify} from '../components/ui/Notifications';
import {randomId} from '../random-id';
import {startDictation, type Dictation} from './dictation';
import styles from '../features/sessions/Sessions.module.css';

type Rect = {x:number; y:number; width:number; height:number;menu:boolean};
type Attempt = {id:string;engine?:Dictation;timeout?:number;rect:Rect};
export function VoiceControl({port,ready}: {port:MessagePort;ready:boolean}) {
  const {t} = useTranslation();
  const notify = useNotify();
  const [rect, setRect] = useState<Rect|null>(null);
  const [busy, setBusy] = useState(false);
  const active = useRef<Attempt|null>(null);
  const button = useRef<HTMLButtonElement>(null);
  function release() {
    const prior = active.current;
    if (!prior) return;
    active.current = null;
    clearTimeout(prior.timeout);
    try { prior.engine?.cancel(); } catch { /* The native document may already be gone. */ }
    port.postMessage({type:'voice',phase:'end',id:prior.id});
    setBusy(false);
  }
  function stop() {
    const attempt = active.current;
    if (!attempt || attempt.timeout) return;
    attempt.timeout = window.setTimeout(release,2500);
    try { attempt.engine?.stop(); }
    catch { notify({error:'sessions:voiceFailed'}); release(); }
  }
  useLayoutEffect(() => {
    const receive = ({data}: MessageEvent) => {
      if (data?.type === 'voice-anchor') {
        const r = data.rect;
        const menu = data.menu === true;
        setRect(r && [r.x,r.y,r.width,r.height].every(Number.isFinite) && r.width >= 24 && r.width <= (menu ? 240 : 64) &&
          r.height >= 24 && r.height <= 64 && r.x >= 0 && r.y >= 0 ? {...r,menu} : null);
      } else if (data?.type === 'voice-focus' && navigator.userActivation?.isActive) {
        button.current?.focus();
      } else if (active.current && data?.id === active.current.id) {
        if (data.type === 'voice-cancel') release();
        if (data.type === 'voice-stop') stop();
      }
    };
    const visibility = () => { if (document.hidden) release(); };
    port.addEventListener('message', receive);
    port.postMessage({type:'voice-locate'});
    document.addEventListener('visibilitychange',visibility);
    window.addEventListener('pagehide',release);
    return () => {
      port.removeEventListener('message',receive);
      document.removeEventListener('visibilitychange',visibility);
      window.removeEventListener('pagehide',release);
      release();
    };
  }, [port]);
  useLayoutEffect(() => { if (!ready) release(); },[ready]);
  function start() {
    if (!ready || !rect || active.current) return;
    const id = randomId();
    const session: Attempt = {id,rect};
    active.current = session;
    setBusy(true);
    port.postMessage({type:'voice',phase:'start',id});
    try {
      session.engine = startDictation(currentLocale(), event => {
        if (active.current !== session) return;
        if (event.phase === 'error') notify({error:'sessions:' + event.code});
        if (event.phase === 'end' || event.phase === 'error') release();
        else port.postMessage({type:'voice', id, ...event});
      });
      if (active.current !== session) session.engine.cancel();
    } catch (error) {
      notify({error});
      release();
    }
  }
  const position = rect ?? (busy ? active.current?.rect : null);
  if (!ready || !position) return null;
  const menu = !busy && position.menu;
  return <button ref={button} type="button" className={styles.voiceTrigger} data-menu={menu || undefined}
    aria-label={t(busy ? 'sessions:voiceStop' : menu ? 'sessions:voiceContinue' : 'sessions:voiceStart')}
    style={{left:position.x,top:position.y,width:position.width,height:position.height}}
    onPointerDown={e=>e.preventDefault()} onClick={event => { if (event.nativeEvent.isTrusted) { if (active.current) stop(); else start(); } }}>
    {busy ? <Square size={16} fill="currentColor"/> : <Mic size={18} aria-hidden="true"/>}
    {menu && t('sessions:voiceContinue')}
  </button>;
}
