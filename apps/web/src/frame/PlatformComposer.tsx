import { ChevronDown, ChevronUp, Send, Square } from 'lucide-react';
import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { RoleplayComposer } from '../features/sessions/composer/RoleplayComposer';
import { ComposerMoreMenu } from '../features/sessions/ComposerMoreMenu';
import { trimTrailingEmptyRoleplayLines } from '@sillyrealms/roleplay';
import { randomId } from '../random-id';
import type { SessionRuntime } from '../../../../packages/sr-sdk/src/stage/runtime';
import styles from '../features/sessions/Sessions.module.css';

export function PlatformComposer({ runtime: r }: { runtime: SessionRuntime }) {
  useSyncExternalStore(r.watch, r.version);
  const [expanded, expand] = useState(true),
    [pending, setPending] = useState(false),
    [error, setError] = useState('');
  const lock = useRef(false),
    editor = useRef<HTMLDivElement>(null);
  const overlay = useRef<HTMLDivElement>(null);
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
    return r.startAssist(randomId());
  }
  function stop() {
    if (r.assistId) return r.command('assist.stop', { requestId: r.assistId });
    return r.active ? r.command('composer.stop', r.active) : Promise.resolve();
  }
  const buttons = [...r.buttons.values()].flat();
  return (
    <div ref={overlay} className="frame-composer">
      {error && (
        <div role="alert">
          {error} <button onClick={() => setError('')}>×</button>
        </div>
      )}
      {expanded && buttons.length > 0 && (
        <div className="frame-capsules">
          <div>
            {buttons.map((b, i) => (
              <button
                key={i}
                title={b.label}
                onClick={() => {
                  void Promise.resolve()
                    .then(() => b.onClick())
                    .catch((e) => setError(String(e)));
                }}
              >
                {b.label}
              </button>
            ))}
          </div>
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
              canAssist={!pending && r.status === 'idle' && r.capabilities.replyAssist && !r.assistId}
              onAssist={() => void act(assist)}
              canRegenerate={!pending && r.status === 'idle' && !r.assistId && r.canRegenerate}
              onRegenerate={() => void act(r.regenerate)}
            />
            <div ref={editor} className={styles.editor}>
              <RoleplayComposer value={r.draft} disabled={!!r.assistId} onChange={r.edit} onSubmit={submit} />
            </div>
          </>
        )}
        {r.active || r.assistId ? (
          <button
            className={expanded ? styles.send : styles.stopCollapsed}
            aria-label="停止生成"
            disabled={pending}
            onClick={() => void act(stop)}
          >
            <Square size={16} />
          </button>
        ) : (
          expanded && (
            <button
              className={styles.send}
              aria-label="发送"
              disabled={pending || r.status !== 'idle' || !r.draft.trim() || r.draft.length > 100000}
              onClick={() => submit(r.draft)}
            >
              <Send size={18} />
            </button>
          )
        )}
      </div>
    </div>
  );
}
