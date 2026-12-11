import {ErrorNotice} from '../../app/ui';
import {useManagement} from '../../app/ManagementData';
import {Loading} from '../../components/ui/Loading';
import {useNotify} from '../../components/ui/Notifications';
import {Button,IconButton} from '../../components/ui/Button';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router-dom';
import {ApiError} from '../../api';
import { Settings2 } from 'lucide-react';
import { SidebarToggle } from '../../components/ui/SidebarToggle';
import { readSession, readStage, type RuntimeConfig } from './client';
import { contextActivationEvent, SessionChannel } from '../../transport/session-events';
import { StageHost } from '../../stage-host/StageHost';
import { loadStageRender } from '../worlds/stage-world';
import { SessionConfiguration } from './SessionConfiguration';
import { SessionContextActivation } from './SessionContextActivation';
import { SessionTokenUsage } from './SessionTokenUsage';
import { sessionStopNotices } from './session-error-notices';
import type { Session } from './types';
import styles from './Sessions.module.css';

export function SessionPage() {
  const { sessionId: id } = useParams();
  if (!id) return null;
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
    [settingsSession, setSettingsSession] = useState<Session | null>(null);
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
      void stream.calibrate()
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
    let connectedBefore = false;
    let sessionRead: AbortController | undefined;
    stream.watch(() => {
      setLabel(stream.connected ? 'connected' : 'connecting');
      alignToolbar();
      if (stream.connected) {
        if (connectedBefore) refresh((n) => n + 1);
        connectedBefore = true;
        refreshActivation(n => n + 1);
        countUsage((n) => n + 1);
      }
    });
    stream.subscribe((e) => {
      if (e.event === contextActivationEvent || e.event === 'world.updated') refreshActivation(n => n + 1);
      if (e.event === 'world.updated') refresh(n => n + 1);
      if (e.event === 'session.configuration.updated') {
        sessionRead?.abort();
        const read = new AbortController();
        sessionRead = read;
        void readSession(id, read.signal).then(item => {
          if (!read.signal.aborted) setSession(current => current && current.updatedAt > item.updatedAt ? current : item);
        }).catch(error => { if (!read.signal.aborted) notify({error}); });
      }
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
      sessionRead?.abort();
      stream.close();
    };
  }, [id, refreshSessions, notify]);
  useEffect(() => {
    const ac = new AbortController();
    if (!channel) return;
    let retryContent = true;
    const fetchStage = () => readStage(id, ac.signal)
      .then(async ({session: s, world, deployment: c}) => {
        if (ac.signal.aborted) return;
        setSession(current => current && current.updatedAt > s.updatedAt ? current : s);
        setConfig((old) => (old && JSON.stringify(old) === JSON.stringify(c) ? old : c));
        const catalogRevision=channel.catalogRevision;
        const next = await loadStageRender(
          world,
          rescue,
          c.debug,
          ac.signal,
          sources.current, {readCatalog:channel.readCatalog,catalogRevision}
        );
        if (!ac.signal.aborted) {
          if (!rescue) sources.current = next.sources;
          setContent((old) => (old?.key === next.key ? old : next));
          setError('');
        }
      })
      .catch((reason) => {
        if (!ac.signal.aborted) {
          if (retryContent && reason instanceof ApiError && ['WORLD_CONTENT_CHANGED','WORLD_REVISION_CONFLICT'].includes(reason.errorCode)) { retryContent=false; void fetchStage(); return; }
          setStageReady(false);
          setError(String(reason));
        }
      });
    void fetchStage();
    return () => ac.abort();
  }, [id, rescue, attempt, revision,channel]);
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
            onClick={() => setSettingsSession(session ?? null)}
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
        {!error && !rootError && channel && config && content && session && (
          <StageHost
            key={content.key + ':' + attempt}
            session={session}
            modelDisabled={label !== 'connected'}
            onSessionSaved={item => {
              setSession(current => current && current.updatedAt > item.updatedAt ? current : item);
              countUsage(n => n+1);
            }}
            channel={channel}
            config={config}
            render={content.render}
            fontSize={(settingsSession ?? session).runtimeConfig.fontSize}
            ready={stageReady}
            onReadyChange={setStageReady}
            onFailure={setRootError}
          />
        )}
      </div>
      {settingsSession && (
        <SessionConfiguration
          session={settingsSession}
          disabled={label === 'generating' || label === 'summarizing'}
          onClose={() => setSettingsSession(null)}
          onSaved={(s) => {
            setSession(s);
            countUsage((n) => n + 1);
          }}
        />
      )}
    </section>
  );
}
