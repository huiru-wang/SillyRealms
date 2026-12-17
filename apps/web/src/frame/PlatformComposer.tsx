import {themeClass} from '@sillyrealms/sdk/theme-contract';
import { ErrorNotification, ErrorReporterContext } from '../../../../packages/sr-sdk/src/error-notification';
import { ArrowRight, Square } from 'lucide-react';
import { useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import type { SessionRuntime } from '../../../../packages/sr-sdk/src/stage/runtime';
import styles from '../features/sessions/Sessions.module.css';

import type {EditorView} from '@codemirror/view';
import {ComposerEditor} from './ComposerEditor';
import {useComposerCommands,isCommandDraft} from './ComposerCommands';
import type {CommandDirectory} from '../../../../packages/sr-sdk/src/stage/commands';
import {ComposerVoiceMeter} from './ComposerVoiceMeter';
import {trackComposerAnchor} from './composer-anchor';
import {voiceDraft} from './voice-draft';

const localCommandNotices = new Map([
  ['REQUEST_TIMEOUT', 'stage:bridge.timeout'],
  ['SESSION_CLOSED', 'stage:bridge.notConnected'],
  ['stage:bridge.disconnected', 'stage:bridge.disconnected'],
  ['PENDING_LIMIT', 'stage:bridge.pendingLimit'],
  ['SESSION_NOT_IDLE', 'sessions:composerRequestPending'],
]);

export function PlatformComposer({ runtime: r, channel, buttons, commands }: { runtime: SessionRuntime; channel: MessagePort; buttons?: React.ReactNode[]; commands?:CommandDirectory }) {
  const { t } = useTranslation();
  const report = useContext(ErrorReporterContext)!;
  useSyncExternalStore(r.watch, r.version);
  const [expanded, expand] = useState(true),
    [pending, setPending] = useState(false);
  const lock = useRef(false),
    editor = useRef<EditorView>(null);
  const overlay = useRef<HTMLDivElement>(null);
  const draft = r.draft;
  const slash = useComposerCommands(commands,r,editor,expanded,report);
  const commandMode = isCommandDraft(draft);
  const live = useRef({submit});
  useLayoutEffect(() => { live.current = {submit}; });
  const mic = useRef<HTMLSpanElement>(null);
  const attempt = useRef<{id: string; update: ReturnType<typeof voiceDraft>} | null>(null);
  const level = useRef(0);
  const [voice, setVoice] = useState<number|null>(null);
  const [voiceHint, setVoiceHint] = useState<'listening' | 'armed' | 'finishing'>('listening');
  const modelAnchor = useRef<HTMLSpanElement>(null);
  const [modelAvailable,setModelAvailable] = useState(false);
  const modelReady = useRef(false);
  useEffect(() => {
    function receive({data}:MessageEvent) {
      if (data?.type !== 'model-availability') return;
      modelReady.current = data.available === true;
      setModelAvailable(modelReady.current);
    }
    channel.addEventListener('message',receive);
    channel.postMessage({type:'model-ready'});
    return () => channel.removeEventListener('message',receive);
  },[channel]);
  useLayoutEffect(() => {
    if (expanded && modelAnchor.current) return trackComposerAnchor(modelAnchor.current,channel,'model');
  },[channel,expanded]);
  const idle = r.connected && r.status === 'idle' && !pending;
  const prediction = expanded && idle && !voice && !draft ? r.prediction : null;
  const voiceAvailable = expanded && idle && !r.active;
  function cancelVoice() {
    if (!attempt.current) return;
    channel.postMessage({type:'voice-cancel', id:attempt.current.id});
    attempt.current = null;
    setVoice(null);
  }
  useLayoutEffect(() => {
    if (expanded && mic.current) return trackComposerAnchor(mic.current, channel, 'voice');
  }, [channel, expanded]);
  useLayoutEffect(() => {
    const publish = () => channel.postMessage({type:'voice-availability', available:voiceAvailable});
    const locate = ({data}: MessageEvent) => { if (data?.type === 'voice-locate') publish(); };
    channel.addEventListener('message', locate);
    publish();
    return () => channel.removeEventListener('message', locate);
  }, [channel, voiceAvailable]);
  useEffect(() => {
    function receive({data}: MessageEvent) {
      if (data?.type !== 'voice' || typeof data.id !== 'string') return;
      if (data.phase === 'start') {
        const field = editor.current;
        if (!field || !mic.current || !r.connected || r.status !== 'idle' || lock.current) {
          channel.postMessage({type:'voice-cancel', id:data.id});
          return;
        }
        attempt.current = {id:data.id, update:voiceDraft(r, field.state.selection.main.from, field.state.selection.main.to)};
        level.current = 0;
        setVoiceHint('listening');
        setVoice(Date.now());
      } else if (attempt.current && attempt.current.id === data.id) {
        if (data.phase === 'armed' || data.phase === 'finishing') setVoiceHint(data.phase);
        if (data.phase === 'end') {
          const current = attempt.current;
          attempt.current = null;
          setVoice(null);
          if (r.connected && r.status === 'idle' && !lock.current &&
              typeof data.textToSend === 'string' && data.textToSend.trim()) {
            const result = current.update(data.textToSend);
            if (result === 'ok') live.current.submit(r.draft);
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
  const expandButton = useRef<HTMLButtonElement>(null);
  const collapseOrigin = useRef<DOMRect | null>(null);
  const focusOnExpand = useRef(false);
  useLayoutEffect(() => {
    const button = expandButton.current;
    if (!expanded && button) {
      button.focus({preventScroll:true});
      const from = collapseOrigin.current;
      collapseOrigin.current = null;
      if (from && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        const to = button.getBoundingClientRect();
        button.animate([
          {transform: `translate(${from.left - to.left}px, ${from.top - to.top}px)`},
          {transform: 'none'},
        ], {duration: 200, easing: 'ease-out'});
      }
    }
    if (expanded && focusOnExpand.current) {
      editor.current?.focus();
      focusOnExpand.current = false;
    }
  }, [expanded]);
  function reportFailure(reason:unknown) {
    // StageBridge attaches a string code to host rejections. The host reports send/stop failures.
    if (reason instanceof Error && 'code' in reason && reason.code === reason.message) return;
    report(localCommandNotices.get(reason instanceof Error ? reason.message : '') ?? 'stage:bridge.sendFailed');
  }
  async function act(fn: () => Promise<unknown>) {
    if (lock.current) return;
    lock.current = true;
    setPending(true);
    try {
      await fn();
    } catch (reason) {
      reportFailure(reason);
    } finally {
      lock.current = false;
      setPending(false);
    }
  }
  function submit(text: string) {
    if (attempt.current || text.length > 100000) return;
    const revision = r.draftRevision;
    function clearSubmittedDraft() {
      if (r.draftRevision === revision) r.edit('');
    }
    if (isCommandDraft(text)) {
      if (slash.startCommand(text)) clearSubmittedDraft();
      return;
    }
    if (!modelReady.current) { report('errors:codes.NARRATIVE_MODEL_NOT_CONFIGURED'); return; }
    if (attempt.current || r.status !== 'idle' || !text.trim() || text.length > 100000) return;
    void act(async () => {
      await r.submitMain(text.startsWith('//') ? text.slice(1) : text,clearSubmittedDraft);
    });
  }
  function stop() {
    return r.active ? r.session().stop(r.active) : Promise.resolve();
  }
  const toggleIcon = (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <rect x="2.5" y="4.5" width="19" height="15" rx="3"/>
      <path d={expanded ? 'M6.5 15.5h5' : 'M12.5 8.5h5'} strokeLinecap="round"/>
    </svg>
  );
  return (
    <div ref={overlay} className="frame-composer" data-sr-composer-surface data-collapsed={!expanded || undefined}>
      {expanded && commandMode && r.active && <button type="button" disabled={slash.running} className={styles.executeCommand} onClick={()=>submit(draft)}>
        {t('sessions:executeCommand')}
      </button>}
      {voice && <ComposerVoiceMeter started={voice} amplitude={level} hint={voiceHint}/>}
      {expanded && !!buttons?.length && <div className={styles.composerButtons}>{buttons}</div>}
      <div className={expanded ? styles.composer+' '+themeClass('composer') : undefined}>
        <ComposerEditor hidden={!expanded} editor={editor} text={draft} generation={r.draftGeneration} selected={slash.selected}
              chip={slash.chip} hint={slash.placeholder || prediction?.text || t('sessions:replyPlaceholder')}
              getPrediction={()=>prediction && prediction === r.prediction && !attempt.current && !lock.current ? prediction.text : null}
              attributes={{...slash.aria,'aria-label':t('sessions:enterMessage'),'aria-multiline':'true'}}
              onEdit={(text,entry)=>{cancelVoice(); slash.edit(text,entry);}}
              onKey={event=>{
                if (slash.keyDown(event)) return true;
                if (event.key==='Enter' && (event.ctrlKey || event.metaKey)) {submit(r.draft);return true;}
                return false;
              }}/>
        {!expanded ? (
          <button ref={expandButton} type="button" className={styles.expand} data-composer-expand
            aria-label={t('sessions:expandComposer')} title={t('sessions:expandComposer')} aria-expanded={false}
            onClick={() => { focusOnExpand.current = true; expand(true); }}>
            {toggleIcon}
          </button>
        ) : (
          <>
            {slash.list}
            <button type="button" className={styles.collapse} aria-expanded={true}
              aria-label={t('sessions:collapseComposer')} title={t('sessions:collapseComposer')}
              onClick={event => {
                collapseOrigin.current = event.currentTarget.getBoundingClientRect();
                expand(false);
              }}>
              {toggleIcon}
            </button>
            <button type="button" className={styles.commandBadge} aria-haspopup="listbox" aria-expanded={slash.open}
              aria-controls={slash.aria['aria-controls']} aria-label={t('sessions:commands')} title={t('sessions:commands')}
              onClick={() => { cancelVoice(); slash.openPicker(); }}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                <rect x="3.5" y="4.5" width="17" height="15" rx="3"/>
                <path d="m14 8-4 8" strokeLinecap="round"/>
              </svg>
            </button>
            <span ref={modelAnchor} className={styles.modelAnchor} aria-hidden="true"/>
            <span ref={mic} className={styles.voiceAnchor} aria-hidden="true"/>
            {draft.length > 100000 && <ErrorNotification message="sessions:messageTooLong"/>}

            <button type="button" className={styles.send}
              aria-label={t(r.active ? 'sessions:stopGeneration' : 'sessions:sendMessage')}
              disabled={commandMode && !r.active ? slash.running || !!voice || draft.length > 100000 : !r.active && (pending || (!!voice || !modelAvailable || r.status !== 'idle' || !draft.trim() || draft.length > 100000))}
              onClick={() => r.active ? void stop().catch(reportFailure) : submit(r.draft)}>
              {r.active ? <Square size={16} aria-hidden="true"/> : <ArrowRight size={19} aria-hidden="true"/>}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
