import { ArrowDown, ChevronDown, ChevronUp, Eye, EyeClosed, Send, Square, ToggleLeft, ToggleRight } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { RoleplayComposer } from '../features/sessions/composer/RoleplayComposer';
import { ComposerMoreMenu } from '../features/sessions/ComposerMoreMenu';
import { trimTrailingEmptyRoleplayLines } from '@sillyrealms/roleplay';
import { randomId } from '../random-id';
import type { ComposerButton, SessionRuntime } from '../../../../packages/sr-sdk/src/stage/runtime';
import styles from '../features/sessions/Sessions.module.css';

function CapsuleIcon({ pressed, toggleIcon }: Pick<ComposerButton, 'pressed' | 'toggleIcon'>) {
  if (pressed === undefined) return null;
  const icons = toggleIcon === 'visibility' ? { on: Eye, off: EyeClosed } : { on: ToggleRight, off: ToggleLeft };
  const Icon = pressed ? icons.on : icons.off;
  return <Icon size={18} aria-hidden="true" />;
}

export function PlatformComposer({ runtime: r }: { runtime: SessionRuntime }) {
  const { t, i18n } = useTranslation();
  useSyncExternalStore(r.watch, r.version);
  const [expanded, expand] = useState(true),
    [pending, setPending] = useState(false),
    [error, setError] = useState('');
  const lock = useRef(false),
    editor = useRef<HTMLDivElement>(null);
  const overlay = useRef<HTMLDivElement>(null);
  const draft = r.draft;
  useLayoutEffect(() => { expand(true); }, [draft]);
  const assistRequest = useRef<string | null>(null);
  useEffect(() => r.events.subscribe(['reply_assist.stopped', 'reply_assist.completed'], event => {
    if (event.data.requestId !== assistRequest.current) return;
    assistRequest.current = null;
    if (event.event === 'reply_assist.stopped' && event.data.stop_reason !== 'cancelled') {
      const reason = event.data.stop_reason;
      setError(i18n.exists('stage:notices.' + reason) ? 'stage:notices.' + reason : reason);
    }
  }), [r, i18n]);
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
    setError('');
    try {
      await fn();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      lock.current = false;
      setPending(false);
    }
  }
  function submit(value: string) {
    const text = trimTrailingEmptyRoleplayLines(value);
    if (r.status !== 'idle' || r.assistId || !text.trim()) return;
    const revision = r.draftRevision;
    void act(async () => {
      await r.send(text);
      if (r.draftRevision === revision) r.edit('');
    });
  }
  function assist() {
    if (r.assistId) return setError('errors:codes.REPLY_ASSIST_ALREADY_ACTIVE');
    if (lock.current) return setError('sessions:composerRequestPending');
    if (!r.connected) return setError('stage:bridge.notConnected');
    const requestId = randomId();
    assistRequest.current = requestId;
    void act(async () => {
      try {
        await r.startAssist(requestId);
      } catch (reason) {
        assistRequest.current = null;
        throw reason;
      }
    });
  }
  function stop() {
    if (r.assistId) return r.command('assist.stop', { requestId: r.assistId });
    return r.active ? r.command('composer.stop', r.active) : Promise.resolve();
  }
  const buttons = expanded ? [...r.buttons.values()].flat() : [];
  const jumpToLatest = [...r.jumpToLatestActions].at(-1);
  return (
    <div ref={overlay} className="frame-composer">
      {error && (
        <div role="alert">
          {t(i18n.exists('errors:codes.' + error) ? 'errors:codes.' + error : error, { defaultValue: error })} <button onClick={() => setError('')}>×</button>
        </div>
      )}
      {(buttons.length > 0 || jumpToLatest) && (
        <div className="frame-composer-toolbar">
          {buttons.length > 0 && (
            <div className="frame-capsules">
              <div>
                {buttons.map((b, i) => (
                  <button
                    key={i}
                    title={b.label}
                    aria-pressed={b.pressed}
                    onClick={() => {
                      void Promise.resolve()
                        .then(() => b.onClick())
                        .catch((e) => setError(String(e)));
                    }}
                  >
                    <CapsuleIcon pressed={b.pressed} toggleIcon={b.toggleIcon} />
                    <span>{b.label}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
          {jumpToLatest && (
            <button type="button" className="frame-jump" title={t('stage:story.latest')} aria-label={t('stage:story.latest')} onClick={jumpToLatest}>
              <ArrowDown size={18} aria-hidden="true" />
            </button>
          )}
        </div>
      )}
      <div className={expanded ? styles.composer : styles.collapsedActions}>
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
              onAssist={assist}
              canRegenerate={!pending && r.status === 'idle' && !r.assistId && r.canRegenerate}
              onRegenerate={() => void act(r.regenerate)}
            />
            <div ref={editor} className={styles.editor}>
              <RoleplayComposer value={draft} disabled={!!r.assistId} onChange={r.edit} onSubmit={submit} />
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
