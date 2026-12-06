import {useLayoutEffect, useRef, useState} from 'react';
import {Mic, Square} from 'lucide-react';
import {useTranslation} from 'react-i18next';
import {currentLocale} from '../i18n/instance';
import {useNotify} from '../components/ui/Notifications';
import {randomId} from '../random-id';
import {startDictation, type Dictation} from './dictation';
import {holdToSendMs, VoicePress} from './push-to-talk';
import styles from '../features/sessions/Sessions.module.css';

type Rect = {x:number; y:number; width:number; height:number;menu:boolean};
type Attempt = {id:string;engine?:Dictation;timeout?:number;holdTimer?:number;press:VoicePress;rect:Rect};
export function VoiceControl({port,ready}: {port:MessagePort;ready:boolean}) {
  const {t} = useTranslation();
  const notify = useNotify();
  const [rect, setRect] = useState<Rect|null>(null);
  const [busy, setBusy] = useState(false);
  const active = useRef<Attempt|null>(null);
  const button = useRef<HTMLButtonElement>(null);
  function finish(textToSend?:string) {
    const prior = active.current;
    if (!prior) return;
    active.current = null;
    clearTimeout(prior.timeout);
    clearTimeout(prior.holdTimer);
    try { prior.engine?.cancel(); } catch { /* The native document may already be gone. */ }
    port.postMessage({type:'voice',phase:'end',id:prior.id,textToSend});
    setBusy(false);
  }
  function release() { finish(); }
  function stop() {
    const attempt = active.current;
    if (!attempt || attempt.timeout) return;
    port.postMessage({type:'voice',phase:'finishing',id:attempt.id});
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
    const escape = (event:KeyboardEvent) => {
      if (active.current && event.key === 'Escape') {
        event.preventDefault();
        release();
      }
    };
    window.addEventListener('keydown',escape);
    window.addEventListener('blur',release);
    port.addEventListener('message', receive);
    port.postMessage({type:'voice-locate'});
    document.addEventListener('visibilitychange',visibility);
    window.addEventListener('pagehide',release);
    return () => {
      window.removeEventListener('keydown',escape);
      window.removeEventListener('blur',release);
      port.removeEventListener('message',receive);
      document.removeEventListener('visibilitychange',visibility);
      window.removeEventListener('pagehide',release);
      release();
    };
  }, [port]);
  useLayoutEffect(() => { if (!ready) release(); },[ready]);
  function start(input:number | 'space' | null, since:number) {
    if (!ready || !rect || active.current) return;
    const id = randomId();
    const session: Attempt = {id,rect,press:new VoicePress(input,since)};
    active.current = session;
    setBusy(true);
    port.postMessage({type:'voice',phase:'start',id});
    if (input !== null) {
      session.holdTimer = window.setTimeout(() => {
        if (active.current === session && session.press.holds(input))
          port.postMessage({type:'voice',phase:'armed',id});
      }, holdToSendMs);
    }
    try {
      session.engine = startDictation(currentLocale(), event => {
        if (active.current !== session) return;
        if (event.phase === 'error') notify({error:'sessions:' + event.code});
        if (event.phase === 'error' || event.phase === 'cancelled') return release();
        if (event.phase === 'end') {
          if (session.press.end() === 'finish') finish(session.press.textToSend);
          return;
        }
        if (event.phase === 'result' && typeof event.confirmedText === 'string')
          session.press.confirmedText = event.confirmedText;
        port.postMessage({type:'voice', id, ...event});
      });
      if (active.current !== session) session.engine.cancel();
    } catch (error) {
      notify({error});
      release();
    }
  }
  function press(input:number | 'space' | null, now:number) {
    const attempt = active.current;
    if (!attempt) start(input,now);
    else if (!attempt.press.isHeld) stop();
  }
  function lift(input:number | 'space', now:number) {
    const attempt = active.current;
    if (!attempt?.press.holds(input)) return;
    clearTimeout(attempt.holdTimer);
    const action = attempt.press.release(input,now);
    if (action === 'stop') stop();
    if (action === 'finish') finish(attempt.press.textToSend);
  }
  const position = rect ?? (busy ? active.current?.rect : null);
  if (!ready || !position) return null;
  const menu = !busy && position.menu;
  return <button ref={button} type="button" className={styles.voiceTrigger} data-menu={menu || undefined}
    aria-label={t(busy ? 'sessions:voiceStop' : menu ? 'sessions:voiceContinue' : 'sessions:voiceStart')}
    style={{left:position.x,top:position.y,width:position.width,height:position.height}}
    title={t(busy ? 'sessions:voiceStop' : 'sessions:voiceGesture')}
    onContextMenu={event => event.preventDefault()}
    onPointerDown={event => {
      if (!event.nativeEvent.isTrusted || !event.isPrimary || event.button !== 0) return;
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      event.currentTarget.focus({preventScroll:true});
      press(event.pointerId,event.timeStamp);
    }}
    onPointerUp={event => { if (event.nativeEvent.isTrusted) lift(event.pointerId,event.timeStamp); }}
    onLostPointerCapture={event => { if (active.current?.press.holds(event.pointerId)) release(); }}
    onPointerCancel={event => { if (active.current?.press.holds(event.pointerId)) release(); }}
    onBlur={release}
    onKeyDown={event => {
      if (event.code !== 'Space' || !event.nativeEvent.isTrusted || event.nativeEvent.isComposing ||
        event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return;
      event.preventDefault();
      if (!event.repeat) press('space',event.timeStamp);
    }}
    onKeyUp={event => {
      if (event.code !== 'Space' || !event.nativeEvent.isTrusted) return;
      event.preventDefault();
      lift('space',event.timeStamp);
    }}
    onClick={event => {
      // A pointer click follows pointerup. Only keyboard/assistive activation needs this fallback.
      if (event.nativeEvent.isTrusted && event.detail === 0) press(null,event.timeStamp);
    }}>
    {busy ? <Square size={16} fill="currentColor"/> : <Mic size={18} aria-hidden="true"/>}
    {menu && t('sessions:voiceContinue')}
  </button>;
}
