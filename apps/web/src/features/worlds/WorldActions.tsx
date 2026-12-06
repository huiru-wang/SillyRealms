import {useNotify} from '../../components/ui/Notifications';
import {Trans,useTranslation} from 'react-i18next';
import {Download,FileOutput,History,Pencil,Trash2} from 'lucide-react';
import {Menu} from '../../components/ui/Menu';
import {WorldMetadataForm} from './WorldForms';
import {useEffect,useRef,useState} from 'react';
import {useNavigate} from 'react-router-dom';
import {Button} from '../../components/ui/Button';
import {Badge} from '../../components/ui/Field';
import {Modal} from '../../components/ui/Modal';
import {ErrorNotice} from '../../app/ui';
import {useManagement} from '../../app/ManagementData';
import {api,ApiError} from '../../api';
import {downloadWorld} from './download';
import type {WorldDetail} from './api/worlds';

export function WorldActions({world,onSaved,onShowVersions}:{world:WorldDetail;onSaved:(world:WorldDetail)=>void;onShowVersions:()=>void}){
 const notify=useNotify();
  const {t} = useTranslation('worlds');
 const [sessionCount,setSessionCount]=useState<number|null>(null),[busy,setBusy]=useState(false);
 const [editing,setEditing]=useState(false);
 const countRequest=useRef<AbortController|null>(null);
 const pending=useRef(false),navigate=useNavigate();const {refreshWorlds,refreshSessions,rememberWorldCleanup}=useManagement();
 useEffect(()=>()=>countRequest.current?.abort(),[]);
 const closeConfirmation=()=>{if(!pending.current)setSessionCount(null);};
 const afterDelete=()=>{refreshWorlds();refreshSessions();navigate('/worlds');};
 async function loadSessionCount(){
  const request=new AbortController();
  countRequest.current=request;
  try{
   const result=await api<{sessionCount:number}>('v1/worlds/'+encodeURIComponent(world.id)+'/session-count',{signal:request.signal});
   if(!Number.isSafeInteger(result.sessionCount)||result.sessionCount<0)throw new ApiError('INVALID_RESPONSE','',200);
   if(!request.signal.aborted)setSessionCount(result.sessionCount);
  }catch(reason){
   if(request.signal.aborted)return;
   setSessionCount(null);
   if(reason instanceof ApiError&&reason.errorCode==='WORLD_NOT_FOUND')afterDelete();
   else notify({error:reason});
  }finally{countRequest.current=null;}
 }
 async function openConfirmation(){
  if(pending.current)return;
  pending.current=true;setBusy(true);
  try{await loadSessionCount();}
  finally{pending.current=false;setBusy(false);}
 }
 const download=async(kind:'export'|'original')=>{
  if(pending.current)return;pending.current=true;setBusy(true);
  try{await downloadWorld(world.id,kind);}catch(reason){notify({error:reason instanceof Error?reason:t('downloadFailed')});}
  finally{pending.current=false;setBusy(false);}
 };
 const remove=async()=>{
  if(pending.current||sessionCount===null)return;pending.current=true;setBusy(true);
  const query=new URLSearchParams({deleteSessions:String(sessionCount>0),expectedSessionCount:String(sessionCount)});
  try{await api('v1/worlds/'+encodeURIComponent(world.id)+'?'+query,{method:'DELETE'});afterDelete();}
  catch(reason){
   if(reason instanceof ApiError&&reason.errorCode==='WORLD_HAS_SESSIONS'){
    notify({error:reason});
    await loadSessionCount();
   }
   else if(reason instanceof ApiError&&reason.errorCode==='WORLD_FILES_DELETE_FAILED'){rememberWorldCleanup({id:world.id,name:world.name});afterDelete();}
   else if(reason instanceof ApiError&&reason.errorCode==='WORLD_NOT_FOUND')afterDelete();
   else notify({error:reason instanceof Error?reason:t('couldNotDelete')});
  }finally{pending.current=false;setBusy(false);}
 };
 return <><Menu context="world" label={t('moreWorldActions')} disabled={busy} items={[
   {label:t('editNameAndTags'),icon:<Pencil size={15}/>,onSelect:()=>setEditing(true)},
   {label:t('publication.versions'),icon:<History size={15}/>,onSelect:onShowVersions},
   {label:t('exportWorld'),icon:<FileOutput size={15}/>,onSelect:()=>void download('export')},
   {label:t('downloadOriginalFile'),icon:<Download size={15}/>,onSelect:()=>void download('original')},
   {label:t('deleteWorld'),icon:<Trash2 size={15}/>,danger:true,separatorBefore:true,onSelect:()=>void openConfirmation()}
  ]}/>
  {editing&&<Modal title={t('nameAndTags')} onClose={()=>setEditing(false)}><WorldMetadataForm world={world} onSaved={item=>{onSaved(item);setEditing(false);}}/></Modal>}
  {sessionCount!==null&&<Modal title={t('deleteWorld')} onBeforeClose={()=>!pending.current} onClose={closeConfirmation} footer={<>
   <Button disabled={busy} onClick={closeConfirmation}>{t('cancel')}</Button>
   <Button variant="primary" intent="danger" loading={busy} onClick={()=>void remove()}>{t(sessionCount>0?'deleteWorldAndSessions':'delete')}</Button>
  </>}>
   <p>{sessionCount>0
    ? <Trans ns="worlds" i18nKey="deleteWithSessionsQuestion" components={{
       worldName:<span>{world.name}</span>,
       sessions:<Badge intent="warning">{t('sessionCount',{count:sessionCount})}</Badge>,
      }}/>
    : t('deleteConfirmation',{name:world.name})}</p>
  </Modal>}
 </>;
}
export function WorldCleanupNotice(){
 const notify=useNotify();
  const {t} = useTranslation('worlds');
 const {worldCleanup,forgetWorldCleanup}=useManagement(),pending=useRef(false);
 const [busy,setBusy]=useState('');
 async function retry(id:string){
  if(pending.current)return;pending.current=true;setBusy(id);
  try{await api('v1/worlds/'+encodeURIComponent(id),{method:'DELETE'});forgetWorldCleanup(id);}
  catch(reason){if(reason instanceof ApiError&&reason.errorCode==='WORLD_NOT_FOUND')forgetWorldCleanup(id);else notify({error:reason instanceof Error?reason:t('cleanupFailed')});}
  finally{pending.current=false;setBusy('');}
 }
 return <>{worldCleanup.map(item=><div key={item.id}><ErrorNotice message={t('worlds:cleanupIncomplete',{name:item.name})}/><Button disabled={!!busy} loading={busy===item.id} onClick={()=>void retry(item.id)}>{t('retryFileCleanup')} · {item.name}</Button></div>)}</>;
}
