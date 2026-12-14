import {themeClass} from '@sillyrealms/sdk/theme-contract';
import {formatDate} from '../i18n/format';
import {ErrorNotice} from './ui';
import {useId,useLayoutEffect,useRef,useState} from 'react';
import {NavLink, useMatch} from 'react-router-dom';
import {useTranslation} from 'react-i18next';
import {ChevronRight,Folder,FolderOpen,MessageCircleMore,Pencil,Trash2} from 'lucide-react';
import {usePagedResourceByKey} from '../data';
import {Button} from '../components/ui/Button';
import {Menu} from '../components/ui/Menu';
import {SessionActionDialog, type SessionAction} from '../features/sessions/SessionActionDialog';
import {useManagement} from './ManagementData';
import type {SessionSummary} from '../features/sessions/types';
import styles from './AppShell.module.css';

type WorldSessionGroup = {
  worldId: string;
  worldName: string;
  sessionCount: number;
  lastSessionUpdatedAt: number;
  sessions: Pick<SessionSummary, 'id' | 'title' | 'updatedAt'>[];
};
const worldKey = (group: WorldSessionGroup) => group.worldId;

export function SidebarSessions() {
  const {t} = useTranslation('common');
  const {worldsRevision, sessionsRevision} = useManagement();
  const groups = usePagedResourceByKey('v1/sessions/groups/worlds?limit=50', worldsRevision + sessionsRevision, worldKey);
  const [action, setAction] = useState<SessionAction | null>(null);

  const currentId = useMatch('/sessions/:sessionId')?.params.sessionId;
  const today = new Date().toDateString();
  return <section className={styles.tree} aria-label={t('sessions')} aria-busy={groups.loading}>
    <h2>{t('sessions')}</h2>
    {!groups.loading && !groups.error && groups.page?.items.length === 0 && (
      <div className={styles.emptySessions} role="status">
        <MessageCircleMore size={22} strokeWidth={1.6} aria-hidden="true"/>
        <span>{t('worlds:noSessionsYet')}</span>
      </div>
    )}
    {groups.page?.items.map(group => <SessionFolder key={group.worldId} group={group} currentId={currentId}
      today={today} onAction={setAction}/>)}
    {groups.error && <ErrorNotice message={groups.error} onRetry={() => groups.page ? void groups.more() : groups.reload()}/>}
    {!groups.error && groups.page?.hasMore && <Button size="compact" disabled={groups.loading} onClick={() => void groups.more()}>{t('loadMore')}</Button>}
    {action && <SessionActionDialog action={action} onClose={() => setAction(null)}/>}
  </section>;
}

function SessionFolder({group, currentId, today, onAction}: {
  group: WorldSessionGroup; currentId?: string; today: string; onAction: (action: SessionAction) => void;
}) {
  const {t} = useTranslation('common');
  const [phase, setPhase] = useState<'open' | 'closing' | 'closed'>('closed');
  const panel = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const open = phase === 'open';
  const FolderIcon = open ? FolderOpen : Folder;
  const {worldName, sessionCount, sessions} = group;

  useLayoutEffect(() => {
    if (phase !== 'closing' || !panel.current) return;
    let closing = true;
    // With reduced motion there are no transitions, so the rows unmount immediately.
    const transitions = panel.current.getAnimations();
    void Promise.allSettled(transitions.map(animation => animation.finished)).then(() => {
      if (closing) setPhase('closed');
    });
    return () => { closing = false; };
  }, [phase]);

  return <div>
    <Button variant="ghost" className={styles.folder} aria-expanded={open} aria-controls={panelId}
      onClick={() => setPhase(open ? 'closing' : 'open')}
      icon={<><ChevronRight size={12} className={styles.folderArrow}/><FolderIcon size={16}/></>}>
      <span>{worldName}</span>
      <small aria-label={t('worlds:sessionCount', {count: sessionCount})}>{sessionCount}</small>
    </Button>
    <div id={panelId} ref={panel} className={styles.folderPanel} data-open={open} inert={!open}>
      <div className={styles.folderClip}>
        {phase !== 'closed' && <div className={styles.sessions}>
          {sessions.map(session => {
            const title = session.title || t('untitledSession');
            const updated = new Date(session.updatedAt);
            const stamp = formatDate(updated, updated.toDateString()===today
              ? {hour:'2-digit',minute:'2-digit',hour12:false} : {month:'numeric',day:'numeric'});
            return <div key={session.id} className={styles.sessionRow+' '+themeClass('session-row')} data-active={currentId === session.id}>
              <NavLink to={'/sessions/' + encodeURIComponent(session.id)} title={title} aria-label={title}><span>{title}</span></NavLink>
              <Menu context="session" label={t('sessions:moreSessionActions', {name: title})} items={[
                {label: t('sessions:rename'), icon: <Pencil size={15}/>, onSelect: () => onAction({kind: 'rename', session})},
                {label: t('delete'), icon: <Trash2 size={15}/>, danger: true, onSelect: () => onAction({kind: 'delete', session})},
              ]}/>
              <time dateTime={updated.toISOString()}>{stamp}</time>
            </div>;
          })}
        </div>}
      </div>
    </div>
  </div>;
}
