import {useNotify} from '../../components/ui/Notifications';
import {useTranslation} from 'react-i18next';
import {Download,FileOutput,History,Pencil,Trash2} from 'lucide-react';
import {Menu} from '../../components/ui/Menu';
import {WorldMetadataForm} from './WorldForms';
import {useEffect,useRef,useState} from 'react';
import {useNavigate,Link} from 'react-router-dom';
import {Button} from '../../components/ui/Button';
import {Modal} from '../../components/ui/Modal';
import {ErrorNotice} from '../../app/ui';
import {useManagement} from '../../app/ManagementData';
import {api,ApiError} from '../../api';
import {downloadWorld} from './download';
import type {WorldDetail} from './api/worlds';

export function WorldActions({world,onSaved,onShowVersions}:{world:WorldDetail;onSaved:(world:WorldDetail)=>void;onShowVersions:()=>void}){
 const notify=useNotify();
  const {t} = useTranslation('worlds');
 const [confirm,setConfirm]=useState(false),[busy,setBusy]=useState(false);
 const [deleteWarning,setDeleteWarning]=useState<{worldId:string;message:Error|string}|null>(null);
 const warning=deleteWarning?.worldId===world.id?deleteWarning:null;
 const [editing,setEditing]=useState(false);
 const pending=useRef(false),navigate=useNavigate();const {refreshWorlds,refreshSessions,rememberWorldCleanup}=useManagement();
 useEffect(()=>{setConfirm(false);setDeleteWarning(null);},[world.id]);
 const closeConfirmation=()=>{if(pending.current)return;setConfirm(false);setDeleteWarning(null);};
 const afterDelete=()=>{refreshWorlds();refreshSessions();navigate('/worlds');};
 const download=async(kind:'export'|'original')=>{
  if(pending.current)return;pending.current=true;setBusy(true);
  try{await downloadWorld(world.id,kind);}catch(reason){notify({error:reason instanceof Error?reason:t('downloadFailed')});}
  finally{pending.current=false;setBusy(false);}
 };
 const remove=async()=>{
  if(pending.current)return;pending.current=true;setBusy(true);
  try{await api('v1/worlds/'+encodeURIComponent(world.id)+(warning?'?deleteSessions=true':''),{method:'DELETE'});afterDelete();}
  catch(reason){
   if(reason instanceof ApiError&&reason.errorCode==='WORLD_HAS_SESSIONS')setDeleteWarning({worldId:world.id,message:reason});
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
   {label:t('deleteWorld'),icon:<Trash2 size={15}/>,danger:true,separatorBefore:true,onSelect:()=>{setDeleteWarning(null);setConfirm(true);}}
  ]}/>
  {editing&&<Modal title={t('nameAndTags')} onClose={()=>setEditing(false)}><WorldMetadataForm world={world} onSaved={item=>{onSaved(item);setEditing(false);}}/></Modal>}
  {confirm&&<Modal title={warning?t('deleteWorldAndSessions'):t('deleteWorld')} onBeforeClose={()=>!pending.current} onClose={closeConfirmation} footer={<><Button disabled={busy} onClick={closeConfirmation}>{t('cancel')}</Button><Button variant="primary" intent="danger" loading={busy} onClick={()=>void remove()}>{warning?t('deleteWorldAndSessions'):t('delete')}</Button></>}><p>{t('worlds:deleteConfirmation',{name:world.name})}</p><Link to={'/sessions?worldId='+encodeURIComponent(world.id)} aria-disabled={busy} onClick={event=>{if(pending.current)event.preventDefault();else closeConfirmation();}}>{t('viewRelatedSessions')}</Link>{warning&&<ErrorNotice message={warning.message}/>}</Modal>}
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
