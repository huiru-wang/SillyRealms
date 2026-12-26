import {themeClass} from '../../ui/theme-contract.js';
import {formatDate} from '../../ui/i18n/format.js';
import {ErrorNotice} from '../../ui/app/ui.js';
import {useId,useLayoutEffect,useRef,useState} from 'react';
import {NavLink, useMatch} from 'react-router-dom';
import {useTranslation} from 'react-i18next';
import {ChevronRight,Folder,FolderOpen,MessageCircleMore} from 'lucide-react';
import {usePagedResourceByKey,useResource,type Page} from '../controls/management/data.js';
import {api} from '../client/request.js';
import {query,segment} from '../client/index.js';
import {Button} from '../../ui/components/ui/Button.js';
import {Menu} from '../../ui/components/ui/Menu.js';
import {SessionActionDialog, type SessionAction} from '../controls/management/SessionActionDialog.js';
import {useManagement} from '../controls/management/ManagementData.js';
import {worldSessionsPath,type WorldSessionGroup} from '../client/world-sessions.js';
import styles from './AppShell.module.css';

const worldKey = (group: WorldSessionGroup) => group.worldId;

async function loadCurrentGroup(sessionId:string,options:RequestInit){
  const {worldId}=await api<{worldId:string}>(worldSessionsPath+'/'+segment(sessionId),options);
  const page=await api<Page<WorldSessionGroup>>(worldSessionsPath+query({worldId}),options);
  return page.items[0]??null;
}

export function SidebarSessions() {
  const {t} = useTranslation('common');
  const {worldsRevision, sessionsRevision} = useManagement();
  const groups = usePagedResourceByKey(worldSessionsPath+'?limit=50', worldsRevision + sessionsRevision, worldKey);
  const [action, setAction] = useState<SessionAction | null>(null);

  const currentId = useMatch('/sessions/:sessionId')?.params.sessionId;
  const items=groups.page?.items??[];
  const current=currentId && items.find(group=>group.sessions.some(session=>session.sessionId===currentId));
  // Resolve just the active world when it falls beyond the loaded pages.
  const extra=useResource(currentId && groups.page?.hasMore && !current ? currentId : null,
    worldsRevision+sessionsRevision,loadCurrentGroup);
  const activeGroup=current||extra.value;
  const folders=extra.value && !items.some(item=>item.worldId===extra.value?.worldId) ? [extra.value,...items] : items;
  const today = new Date().toDateString();
  return <section className={styles.tree} aria-label={t('sessions')} aria-busy={groups.loading}>
    <h2>{t('sessions')}</h2>
    {!groups.loading && !groups.error && groups.page?.items.length === 0 && (
      <div className={styles.emptySessions} role="status">
        <MessageCircleMore size={22} strokeWidth={1.6} aria-hidden="true"/>
        <span>{t('worlds:noSessionsYet')}</span>
      </div>
    )}
    {folders.map(group => <SessionFolder key={group.worldId} group={group} activeId={group===activeGroup?currentId:undefined}
      today={today} onAction={setAction}/>)}
    {extra.error && <ErrorNotice message={extra.error} onRetry={extra.reload}/>}
    {groups.error && <ErrorNotice message={groups.error} onRetry={() => groups.page ? void groups.more() : groups.reload()}/>}
    {!groups.error && groups.page?.hasMore && <Button size="compact" disabled={groups.loading} onClick={() => void groups.more()}>{t('loadMore')}</Button>}
    {action && <SessionActionDialog action={action} onClose={() => setAction(null)}/>}
  </section>;
}

function SessionFolder({group, activeId, today, onAction}: {
  group: WorldSessionGroup; activeId:string|undefined; today: string; onAction: (action: SessionAction) => void;
}) {
  const {t} = useTranslation('common');
  const [phase, setPhase] = useState<'open' | 'closing' | 'closed'>(activeId?'open':'closed');
  const activeRow=useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const open = phase === 'open';
  const FolderIcon = open ? FolderOpen : Folder;
  const {worldName, sessions} = group;
  const sessionCount=sessions.length;

  useLayoutEffect(()=>{
    if(!activeId)return;
    setPhase('open');
    const frame=requestAnimationFrame(()=>activeRow.current?.scrollIntoView({block:'nearest',inline:'nearest'}));
    return ()=>cancelAnimationFrame(frame);
  },[activeId]);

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
            return <div key={session.sessionId} ref={activeId===session.sessionId?activeRow:null}
              className={styles.sessionRow+' '+themeClass('session-row')} data-active={activeId === session.sessionId}>
              <NavLink to={'/sessions/' + encodeURIComponent(session.sessionId)} title={title} aria-label={title}><span>{title}</span></NavLink>
              <Menu context="session" label={t('sessions:moreSessionActions', {name: title})} items={[
                {label: t('sessions:rename'), onSelect: () => onAction({kind: 'rename', session})},
                {label: t('delete'), danger: true, onSelect: () => onAction({kind: 'delete', session})},
              ]}/>
              <time dateTime={updated.toISOString()}>{stamp}</time>
            </div>;
          })}
        </div>}
      </div>
    </div>
  </div>;
}
