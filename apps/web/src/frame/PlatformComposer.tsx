import { ErrorReporterContext } from '../../../../packages/sr-sdk/src/error-notification';
import { ChevronDown, ChevronUp, Mic, Send, Square } from 'lucide-react';
import { useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { RoleplayComposer } from '../features/sessions/composer/RoleplayComposer';
import { ComposerMoreMenu } from '../features/sessions/ComposerMoreMenu';
import { trimTrailingEmptyRoleplayLines } from '@sillyrealms/roleplay';
import { randomId } from '../random-id';
import type { SessionRuntime } from '../../../../packages/sr-sdk/src/stage/runtime';
import styles from '../features/sessions/Sessions.module.css';

import {ComposerVoiceMeter} from './ComposerVoiceMeter';
import {trackVoiceAnchor} from './voice-anchor';
import {voiceDraft} from './voice-draft';

export function PlatformComposer({ runtime: r, channel, buttons }: { runtime: SessionRuntime; channel: MessagePort; buttons?: React.ReactNode[] }) {
  const { t } = useTranslation();
  const report = useContext(ErrorReporterContext)!;
  useSyncExternalStore(r.watch, r.version);
  const [expanded, expand] = useState(true),
    [pending, setPending] = useState(false);
  const lock = useRef(false),
    editor = useRef<HTMLDivElement>(null);
  const overlay = useRef<HTMLDivElement>(null);
  const draft = r.draft;
  const captureVoice = useRef<(() => (text:string)=>string)|null>(null);
  const mic = useRef<HTMLSpanElement>(null);
  const attempt = useRef<{id: string; update: ReturnType<typeof voiceDraft>} | null>(null);
  const level = useRef(0);
  const [voice, setVoice] = useState<number|null>(null);
  const [voiceHint, setVoiceHint] = useState<'listening' | 'armed' | 'finishing'>('listening');
  const [menuAnchor, setMenuAnchor] = useState<HTMLButtonElement|null>(null);
  const openMenuAnchor = useRef(menuAnchor);
  openMenuAnchor.current = menuAnchor;
  const idle = r.connected && r.status === 'idle' && !r.assistId && !pending;
  const showMic = expanded && !voice && !draft.trim() && !r.active && !r.assistId;
  function cancelVoice() {
    if (!attempt.current) return;
    channel.postMessage({type:'voice-cancel', id:attempt.current.id});
    attempt.current = null;
    setVoice(null);
  }
  useLayoutEffect(() => {
    const anchor = showMic || voice ? mic.current : menuAnchor;
    if (anchor && idle) return trackVoiceAnchor(anchor, channel, anchor === menuAnchor);
  }, [channel, showMic, !!voice, idle, menuAnchor]);
  useEffect(() => {
    function receive({data}: MessageEvent) {
      if (data?.type !== 'voice' || typeof data.id !== 'string') return;
      if (data.phase === 'start') {
        if (!captureVoice.current || (!mic.current && !openMenuAnchor.current) || !r.connected || r.status !== 'idle' || r.assistId || lock.current) {
          channel.postMessage({type:'voice-cancel', id:data.id});
          return;
        }
        attempt.current = {id:data.id, update:voiceDraft(r, captureVoice.current())};
        level.current = 0;
        setVoiceHint('listening');
        setVoice(Date.now());
      } else if (attempt.current && attempt.current.id === data.id) {
        if (data.phase === 'armed' || data.phase === 'finishing') setVoiceHint(data.phase);
        if (data.phase === 'end') {
          const current = attempt.current;
          attempt.current = null;
          setVoice(null);
          if (r.connected && r.status === 'idle' && !r.assistId && !lock.current &&
              typeof data.textToSend === 'string' && data.textToSend.trim()) {
            const result = current.update(data.textToSend);
            if (result === 'ok') submit(r.draft);
            else if (result === 'limit') report('sessions:messageTooLong');
          }
          return;
        }
        if (data.phase === 'result' && typeof data.text === 'string') {
          const result = attempt.current?.update(data.text);
          if (result !== 'ok') {
            if (result === 'limit') report('sessions:messageTooLong');
            cancelVoice();
          }
        }
        if (Number.isFinite(data.level)) level.current = Math.min(1,Math.max(0,data.level));
      }
    }
    channel.addEventListener('message',receive);
    return () => {
      channel.removeEventListener('message',receive);
      if (attempt.current) channel.postMessage({type:'voice-cancel',id:attempt.current.id});
      attempt.current = null;
    };
  }, [r,channel,report]);
  useEffect(() => {
    if (!idle || !expanded) cancelVoice();
  }, [idle,expanded]);
  useLayoutEffect(() => { expand(true); }, [draft]);
  useLayoutEffect(() => {
    const element = overlay.current;
    const shell = element?.parentElement;
    if (!element || !shell) return;
    const measure = () => shell.style.setProperty('--sr-composer-inset', element.offsetHeight + 'px');
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element, {box:'border-box'});
    return () => {
      observer.disconnect();
      shell.style.removeProperty('--sr-composer-inset');
    };
  }, []);
  const focusOnExpand = useRef(false);
  useLayoutEffect(() => {
    if (expanded && focusOnExpand.current) {
      editor.current?.querySelector<HTMLElement>('[contenteditable="true"]')?.focus();
      focusOnExpand.current = false;
    }
  }, [expanded]);
  async function act(fn: () => Promise<unknown>) {
    if (lock.current) return;
    lock.current = true;
    setPending(true);
    try {
      await fn();
    } catch (reason) {
      report(reason instanceof Error ? reason.message : String(reason));
    } finally {
      lock.current = false;
      setPending(false);
    }
  }
  function submit(value: string) {
    const text = trimTrailingEmptyRoleplayLines(value);
    if (attempt.current || r.status !== 'idle' || r.assistId || !text.trim()) return;
    const revision = r.draftRevision;
    void act(async () => {
      await r.send(text);
      if (r.draftRevision === revision) r.edit('');
    });
  }
  function assist() {
    if (r.assistId) return report('errors:codes.REPLY_ASSIST_ALREADY_ACTIVE');
    if (lock.current) return report('sessions:composerRequestPending');
    if (!r.connected) return report('stage:bridge.notConnected');
    const requestId = randomId();
    void act(() => r.startAssist(requestId));
  }
  function stop() {
    if (r.assistId) return r.command('assist.stop', { requestId: r.assistId });
    return r.active ? r.command('composer.stop', r.active) : Promise.resolve();
  }
  return (
    <div ref={overlay} className="frame-composer">
      {voice && <ComposerVoiceMeter started={voice} amplitude={level} hint={voiceHint}/>}
      {expanded && !!buttons?.length && <div className={styles.composerButtons}>{buttons}</div>}
      <div className={expanded ? styles.composer+' sr-composer' : styles.collapsedActions}>
        <button
          type="button"
          className={expanded ? styles.collapse : styles.expand}
          aria-label={expanded ? '收起输入框' : '展开输入框'}
          aria-expanded={expanded}
          onClick={() => {
            focusOnExpand.current = !expanded;
            expand(!expanded);
          }}
        >
          {expanded ? <ChevronDown size={19} /> : <ChevronUp size={19} />}
        </button>
        {expanded && (
          <>
            <ComposerMoreMenu
              onAssist={() => { cancelVoice(); assist(); }}
              key={voice ? 'listening' : 'editing'}
              voiceAnchor={idle && !!draft.trim() && !voice ? setMenuAnchor : undefined}
              onFocusVoice={() => channel.postMessage({type:'voice-focus'})}
              canRegenerate={!pending && r.status === 'idle' && !r.assistId && r.canRegenerate}
              onRegenerate={() => { cancelVoice(); void act(r.regenerate); }}
            />
            <div ref={editor} className={styles.editor}>
              <RoleplayComposer captureVoice={captureVoice} value={draft} disabled={!!r.assistId} onChange={text => { if (text !== r.draft) { cancelVoice(); r.edit(text); } }} onSubmit={submit} />
            </div>
            {r.active || r.assistId ? (
              <button
                className={styles.send}
                aria-label="停止生成"
                disabled={pending}
                onClick={() => void act(stop)}
              >
                <Square size={16} />
              </button>
            ) : voice ? (
              <span ref={mic} className={styles.send} aria-hidden="true">
                <Square size={16} fill="currentColor"/>
              </span>
            ) : showMic ? (
              <span className={styles.send+' '+styles.voicePlaceholder} ref={mic} aria-hidden="true"><Mic size={18}/></span>
            ) : (
              <button
                className={styles.send}
                aria-label="发送"
                disabled={pending || r.status !== 'idle' || !r.draft.trim() || r.draft.length > 100000}
                onClick={() => submit(r.draft)}
              >
                <Send size={18} />
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
