import {ErrorNotice} from '../../app/ui';
import {useManagement} from '../../app/ManagementData';
import {Loading} from '../../components/ui/Loading';
import {useNotify} from '../../components/ui/Notifications';
import {Button,IconButton} from '../../components/ui/Button';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../api';
import type { RunPage } from '../../../../../packages/sr-sdk/src/stage-contract';
import { Settings2 } from 'lucide-react';
import { SidebarToggle } from '../../components/ui/SidebarToggle';
import { readSession, readRuntimeConfig, type RuntimeConfig } from './client';
import { contextActivationEvent, SessionChannel } from '../../transport/session-events';
import { StageHost } from '../../stage-host/StageHost';
import { loadStageRender } from '../worlds/stage-world';
import { SessionConfiguration } from './SessionConfiguration';
import { SessionContextActivation } from './SessionContextActivation';
import { SessionTokenUsage } from './SessionTokenUsage';
import { sessionStopNotices } from './session-error-notices';
import type { Session } from './types';
import styles from './Sessions.module.css';

export function SessionPage({ id }: { id: string }) {
  return <SessionScreen key={id} id={id} />;
}
function SessionScreen({ id }: { id: string }) {
  const { t } = useTranslation('sessions');
  const {refreshSessions} = useManagement();
  const notify = useNotify();
  const section = useRef<HTMLElement>(null);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const resize = () => section.current?.style.setProperty('--session-viewport-height', viewport.height + 'px');
    resize();
    viewport.addEventListener('resize', resize);
    return () => viewport.removeEventListener('resize', resize);
  }, []);
  const [channel, setChannel] = useState<SessionChannel | null>(null);
  const [session, setSession] = useState<Session>(),
    [config, setConfig] = useState<RuntimeConfig>();
  const sources = useRef<Awaited<ReturnType<typeof loadStageRender>>['sources']>(undefined);
  const [content, setContent] = useState<Awaited<ReturnType<typeof loadStageRender>>>();
  const [stageReady, setStageReady] = useState(false);
  const [attempt, retry] = useState(0),
    [revision, refresh] = useState(0),
    [activationRevision, refreshActivation] = useState(0),
    [usage, countUsage] = useState(0);
  const [error, setError] = useState(''),
    [rootError, setRootError] = useState(''),
    [rescue, setRescue] = useState(false);
  const [label, setLabel] = useState('connecting'),
    [settings, showSettings] = useState(false),
    [font, setFont] = useState<number | null>(null);
  useEffect(() => {
    const stream = new SessionChannel(id);
    const reportStop = sessionStopNotices(notify);
    stream.subscribe(reportStop);
    let execution: string | null = null;
    let calibration: AbortController | undefined;
    function alignToolbar() {
      calibration?.abort();
      if (!stream.connected) return;
      const read = new AbortController();
      calibration = read;
      void api<RunPage>('v1/sessions/' + encodeURIComponent(id) + '/narrative/runs?limit=1', {
        signal: read.signal,
        cache: 'no-store',
      })
        .then((page) => {
          if (read.signal.aborted) return;
          const latest = page.items[0];
          if (latest?.status === 'stopped' && latest.assistantEntryId === execution) {
            reportStop({ event: 'run.stopped', data: { assistantEntryId: execution, stop_reason: latest.stopReason } });
          }
          execution = page.activeRunId ? (page.items[0]?.assistantEntryId ?? null) : null;
          setLabel(execution ? 'generating' : 'connected');
        })
        .catch(() => {});
    }
    stream.watch(() => {
      setLabel(stream.connected ? 'connected' : 'connecting');
      alignToolbar();
      if (stream.connected) {
        refresh((n) => n + 1);
        refreshActivation(n => n + 1);
        countUsage((n) => n + 1);
      }
    });
    stream.subscribe((e) => {
      if (e.event === contextActivationEvent || e.event === 'world.updated') refreshActivation(n => n + 1);
      if (e.event === 'world.updated' || e.event === 'session.configuration.updated') refresh((n) => n + 1);
      if (['run.created', 'run.completed', 'run.stopped', 'run.summarizing', 'run.summarized'].includes(e.event))
        calibration?.abort();
      if (e.event === 'run.created') {
        execution = String(e.data.assistantEntryId);
        setLabel('generating');
      }
      if (e.event === 'run.summarizing') setLabel('summarizing');
      if (e.event === 'run.summarized') setLabel('generating');
      if (e.event === 'run.usage') countUsage((n) => n + 1);
      if (
        (e.event === 'run.completed' || e.event === 'run.stopped') &&
        (!execution || execution === e.data.assistantEntryId)
      ) {
        execution = null;
        setLabel('connected');
        refreshSessions();
      }
    });
    setChannel(stream);
    void stream.open();
    return () => {
      calibration?.abort();
      stream.close();
    };
  }, [id, refreshSessions, notify]);
  useEffect(() => {
    const ac = new AbortController();
    void Promise.all([readSession(id, ac.signal), readRuntimeConfig(id, ac.signal)])
      .then(async ([s, c]) => {
        if (ac.signal.aborted) return;
        setSession(s);
        setConfig((old) => (old && JSON.stringify(old) === JSON.stringify(c) ? old : c));
        const next = await loadStageRender(
          s.worldId,
          rescue,
          c.debug,
          ac.signal,
          sources.current
        );
        if (!ac.signal.aborted) {
          sources.current = next.sources;
          setContent((old) => (old?.key === next.key ? old : next));
          setError('');
        }
      })
      .catch((reason) => {
        if (!ac.signal.aborted) {
          setStageReady(false);
          setError(String(reason));
        }
      });
    return () => ac.abort();
  }, [id, rescue, attempt, revision]);
  const cfg = session?.runtimeConfig;
  const capabilities = session?.capabilities;
  function reload(useDefault: boolean) {
    setError('');
    setRootError('');
    setStageReady(false);
    setContent(undefined);
    setRescue(useDefault);
    retry((n) => n + 1);
  }
  return (
    <section ref={section} className={styles.detail} data-session-detail={id}>
      <header className={styles.topbar}>
        <SidebarToggle />
        <div className={styles.identity}>
          <h1 title={[session?.title, session?.worldName].filter(Boolean).join(' · ')}>
            {session?.title || session?.worldName}
          </h1>
        </div>
        <div className={styles.topActions}>
          <SessionContextActivation sessionId={id} worldId={session?.worldId} refreshKey={activationRevision} />
          <SessionTokenUsage sessionId={id} refreshKey={usage} />
          <span role="status" className={styles.status} data-connected={channel?.connected ?? false}>
            <i aria-hidden />
            {t(label)}
          </span>
          <IconButton
            disabled={!session}
            onClick={() => showSettings(true)}
            aria-label={t('settings')}
          >
            <Settings2 size={18} />
          </IconButton>
        </div>
      </header>
      {(error || rootError) && (
        <div>
          <ErrorNotice message={error || rootError}/> <Button onClick={() => reload(false)}>{t('common:retry')}</Button>{' '}
          <Button onClick={() => reload(true)}>使用默认舞台</Button>
        </div>
      )}
      <div className={styles.stageSlot}>
        {!error && !rootError && !stageReady && <Loading fill text={t('preparingStage')} />}
        {!error && !rootError && channel && config && content && capabilities && (
          <StageHost
            key={content.key + ':' + attempt}
            sessionId={id}
            channel={channel}
            config={config}
            render={content.render}
            capabilities={capabilities}
            fontSize={font ?? cfg!.fontSize}
            ready={stageReady}
            onReadyChange={setStageReady}
            onFailure={setRootError}
          />
        )}
      </div>
      {settings && session && (
        <SessionConfiguration
          session={session}
          disabled={label === 'generating' || label === 'summarizing'}
          onFontSize={setFont}
          onClose={() => {
            showSettings(false);
            setFont(null);
          }}
          onSaved={(s) => {
            setSession(s);
            countUsage((n) => n + 1);
          }}
        />
      )}
    </section>
  );
}
