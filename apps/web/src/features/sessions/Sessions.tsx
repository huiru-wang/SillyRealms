import {useTranslation} from 'react-i18next';
import {i18n} from '../../i18n/instance.ts';
import {useState} from 'react';
import {Link,useParams,useSearchParams} from 'react-router-dom';
import {Plus,Trash2} from 'lucide-react';
import {Button,IconButton} from '../../components/ui/Button';
import {PageHeader} from '../../components/ui/PageHeader';
import {usePagedResource} from '../../data';
import {ErrorNotice,Loading} from '../../app/ui';
import {useManagement} from '../../app/ManagementData';
import {SessionActionDialog} from './SessionActionDialog';
import {SessionRow} from './SessionRow';
import styles from './Sessions.module.css';

import {CreateSessionDialog} from './CreateSessionDialog';
import {SessionPage} from './SessionPage';
import type {SessionSummary} from './types';

export function SessionListPage(){
  useTranslation();
 const [query,setQuery]=useSearchParams(),worldId=query.get('worldId')??'';
 const {sessionsRevision}=useManagement();
 const list=usePagedResource<SessionSummary>('v1/sessions?limit=20'+(worldId?'&worldId='+encodeURIComponent(worldId):''),sessionsRevision);
 const [creating,setCreating]=useState(false),[confirmation,setConfirmation]=useState<SessionSummary|null>(null);
 return <section className={styles.listPage}>
  <PageHeader title={i18n.t("common:sessions")} actions={<Button variant="primary" icon={<Plus size={16}/>} onClick={()=>setCreating(true)}>{i18n.t("sessions:create")}</Button>}/>
  {worldId&&<div className="library-controls"><Link to={'/worlds/'+encodeURIComponent(worldId)}>{i18n.t("sessions:backToWorld")}</Link> · <Button variant="text" onClick={()=>setQuery({})}>{i18n.t("sessions:allSessions")}</Button></div>}
  {list.error&&<ErrorNotice message={list.error} onRetry={()=>list.page?void list.more():list.reload()}/>}
  {list.loading&&!list.page&&<Loading/>}
  <div className={styles.list}>{list.page?.items.map(item=><SessionRow key={item.id} id={item.id} worldId={item.worldId} title={item.title} updatedAt={item.updatedAt} cover={item.cover} actions={<IconButton intent="danger" aria-label={i18n.t("common:delete")+(item.title||i18n.t("common:untitledSession"))} onClick={()=>{setConfirmation(item);}}><Trash2 size={17}/></IconButton>}/>)}</div>
  {list.page?.items.length===0&&<div className="empty"><h2>{worldId?i18n.t("sessions:worldHasNoSessions"):i18n.t("sessions:empty")}</h2><p>{i18n.t("sessions:emptyHint")}</p></div>}
  {list.page?.hasMore&&<Button disabled={list.loading} onClick={()=>void list.more()}>{i18n.t("common:loadMore")}</Button>}
  {creating&&<CreateSessionDialog worldId={worldId} onClose={()=>setCreating(false)}/>}
  {confirmation&&<SessionActionDialog action={{kind:"delete",session:confirmation}} onClose={()=>setConfirmation(null)}/>}
 </section>;
}

export function SessionDetailPage(){
  useTranslation();const {sessionId}=useParams();return <SessionPage key={sessionId} id={sessionId!}/>;}
