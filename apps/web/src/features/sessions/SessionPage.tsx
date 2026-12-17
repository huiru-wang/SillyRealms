import {themeClass} from '@sillyrealms/sdk/theme-contract';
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
import type {Deployment} from './client';
import {SessionDetails} from './session-details';
import { SessionChannel } from '../../transport/session-events';
import { StageHost } from '../../stage-host/StageHost';
import { loadStageRender } from '../worlds/stage-world';
import { SessionConfiguration } from './SessionConfiguration';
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
  const [connection, setConnection] = useState<{channel:SessionChannel; details:SessionDetails}>();
  const {channel, details} = connection ?? {};
  const [configError, setConfigError] = useState('');
  const [session, setSession] = useState<Session>(),
    [deployment, setDeployment] = useState<Deployment>();
  const sources = useRef<Awaited<ReturnType<typeof loadStageRender>>['sources']>(undefined);
  const [content, setContent] = useState<Awaited<ReturnType<typeof loadStageRender>>>();
  const [executing,setExecuting] = useState(false);
  const [stageReady, setStageReady] = useState(false);
  const [attempt, retry] = useState(0),
    [revision, refresh] = useState(0),
    [usage, countUsage] = useState(0);
  const [error, setError] = useState(''),
    [rootError, setRootError] = useState(''),
    [rescue, setRescue] = useState(false);
  const [label, setLabel] = useState('connecting'),
    [settingsSession, setSettingsSession] = useState<Session | null>(null);
  useEffect(() => {
    const stream = new SessionChannel(id);
    const reportStop = sessionStopNotices(notify);
    stream.subscribe(e=>{if(e.data.threadId==='main') reportStop(e);});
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
          if (latest?.status === 'stopped' && latest.id === execution) {
            reportStop({ event: 'run.stopped', data: { runId: execution, stop_reason: latest.stopReason } });
          }
          execution = page.activeRunId;
          setLabel(execution ? 'generating' : 'connected');
        })
        .catch(() => {});
    }
    let connectedBefore = false;
    const sessionDetails = new SessionDetails(id, setSession, setConfigError);
    stream.watch(() => {
      sessionDetails.connection(stream.connected);
      setLabel(stream.connected ? 'connected' : 'connecting');
      alignToolbar();
      if (stream.connected) {
        if (connectedBefore) refresh((n) => n + 1);
        connectedBefore = true;
        countUsage((n) => n + 1);
      }
    });
    stream.subscribe((e) => {
      if (['run.created','run.completed','run.stopped'].includes(e.event)) void sessionDetails.refresh();
      if (e.event.startsWith('run.') && e.data.threadId !== 'main') return;
      if (e.event === 'world.updated') refresh(n => n + 1);
      if (e.event === 'session.configuration.updated') void sessionDetails.refresh();
      if (['run.created', 'run.completed', 'run.stopped', 'run.summarizing', 'run.summarized'].includes(e.event))
        calibration?.abort();
      if (e.event === 'run.created') {
        execution = String(e.data.runId);
        setLabel('generating');
      }
      if (e.event === 'run.summarizing') setLabel('summarizing');
      if (e.event === 'run.summarized') setLabel('generating');
      if (e.event === 'run.usage' || e.event === 'run.completed' || e.event === 'run.stopped') countUsage((n) => n + 1);
      if (
        (e.event === 'run.completed' || e.event === 'run.stopped') &&
        (!execution || execution === e.data.runId)
      ) {
        execution = null;
        setLabel('connected');
        refreshSessions();
      }
    });
    setConnection({channel:stream, details:sessionDetails});
    void stream.open();
    return () => {
      calibration?.abort();
      sessionDetails.close();
      stream.close();
    };
  }, [id, refreshSessions, notify]);
  useEffect(() => {
    const ac = new AbortController();
    if (!channel || !details) return;
    let retryContent = true;
    const fetchStage = () => details.loadStage(ac.signal)
      .then(async ({world, deployment: c}) => {
        if (ac.signal.aborted) return;
        setDeployment((old) => (old && JSON.stringify(old) === JSON.stringify(c) ? old : c));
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
  }, [id, rescue, attempt, revision, channel, details]);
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
      <header className={styles.topbar+' '+themeClass('session-toolbar')}>
        <SidebarToggle />
        <div className={styles.identity}>
          <h1 title={[session?.title, session?.worldName].filter(Boolean).join(' · ')}>
            {session?.title || session?.worldName}
          </h1>
        </div>
        <div className={styles.topActions}>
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
      {configError && details && !error && !rootError && <div>
        <ErrorNotice message={configError}/>
        <Button onClick={() => void details.refresh()}>{t('common:retry')}</Button>
      </div>}
      <div className={styles.stageSlot}>
        {!error && !rootError && !stageReady && <Loading fill text={t('preparingStage')} />}
        {!error && !rootError && channel && details && deployment && content && session && (
          <StageHost
            key={content.key + ':' + attempt}
            session={session}
            modelDisabled={label !== 'connected' || session.busy || executing}
            onBusy={busy=>{
              setExecuting(busy);
              if (!busy && session.busy) void details.refresh();
            }}
            onSessionSaved={item => {
              details.saved(item);
              countUsage(n => n+1);
            }}
            channel={channel}
            details={details}
            deployment={deployment}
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
          disabled={executing || !!session?.busy || label === 'generating' || label === 'summarizing'}
          onClose={() => setSettingsSession(null)}
          onSaved={(s) => {
            details?.saved(s);
            countUsage((n) => n + 1);
          }}
        />
      )}
    </section>
  );
}
