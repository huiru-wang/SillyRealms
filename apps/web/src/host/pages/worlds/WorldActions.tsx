import {useNotify} from '../../../ui/components/ui/Notifications.js';
import {Trans,useTranslation} from 'react-i18next';
import {Menu} from '../../../ui/components/ui/Menu.js';
import {WorldMetadataForm} from './WorldForms.js';
import {useEffect,useRef,useState} from 'react';
import {useNavigate} from 'react-router-dom';
import {Button} from '../../../ui/components/ui/Button.js';
import {Badge} from '../../../ui/components/ui/Field.js';
import {Modal} from '../../../ui/components/ui/Modal.js';
import {useManagement} from '../../controls/management/ManagementData.js';
import {api,ApiError} from '../../client/request.js';
import {downloadWorld} from './download.js';
import type {WorldDetail} from './api/worlds.js';

export function WorldActions({world,onSaved,onShowVersions}:{world:WorldDetail;onSaved:(world:WorldDetail)=>void;onShowVersions:()=>void}){
 const notify=useNotify();
  const {t} = useTranslation('worlds');
 const [sessionCount,setSessionCount]=useState<number|null>(null),[busy,setBusy]=useState(false);
 const [editing,setEditing]=useState(false);
 const countRequest=useRef<AbortController|null>(null);
 const pending=useRef(false),navigate=useNavigate();const {refreshWorlds,refreshSessions}=useManagement();
 useEffect(()=>()=>countRequest.current?.abort(),[]);
 const closeConfirmation=()=>{if(!pending.current)setSessionCount(null);};
 const afterDelete=()=>{refreshWorlds();refreshSessions();navigate('/worlds');};
 async function loadSessionCount(){
  const request=new AbortController();
  countRequest.current=request;
  try{
   const result=await api<{count:number}>('/worlds/'+encodeURIComponent(world.id)+'/session-count',{signal:request.signal});
   if(!Number.isSafeInteger(result.count)||result.count<0)throw new ApiError('INVALID_RESPONSE','',200);
   if(!request.signal.aborted)setSessionCount(result.count);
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
  try{await downloadWorld(world,kind);}catch(reason){notify({error:reason instanceof Error?reason:t('downloadFailed')});}
  finally{pending.current=false;setBusy(false);}
 };
 const remove=async()=>{
  if(pending.current||sessionCount===null)return;pending.current=true;setBusy(true);
  const body=JSON.stringify({deleteSessions:sessionCount>0,expectedSessionCount:sessionCount});
  try{await api('/worlds/'+encodeURIComponent(world.id),{method:'DELETE',body});afterDelete();}
  catch(reason){
   if(reason instanceof ApiError&&reason.errorCode==='WORLD_DELETE_CONFIRMATION'){
    notify({error:reason});
    await loadSessionCount();
   }
   else if(reason instanceof ApiError&&reason.errorCode==='WORLD_FILES_CLEANUP_FAILED'){notify({error:t("worlds:cleanupIncomplete",{name:world.name})});afterDelete();}
   else if(reason instanceof ApiError&&reason.errorCode==='WORLD_NOT_FOUND')afterDelete();
   else notify({error:reason instanceof Error?reason:t('couldNotDelete')});
  }finally{pending.current=false;setBusy(false);}
 };
 return <><Menu context="world" label={t('moreWorldActions')} disabled={busy} items={[
   {label:t('editNameAndTags'),onSelect:()=>setEditing(true)},
   {label:t('publication.versions'),onSelect:onShowVersions},
   {label:t('exportWorld'),onSelect:()=>void download('export')},
   {label:t('downloadOriginalFile'),onSelect:()=>void download('original')},
   {label:t('deleteWorld'),danger:true,separatorBefore:true,onSelect:()=>void openConfirmation()}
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
