import {requestWorldDetail} from './api/worlds.js';
import {useNotify} from '../../../ui/components/ui/Notifications.js';
import {useTranslation} from 'react-i18next';
import {useEffect,useRef,useState} from 'react';
import {Button} from '../../../ui/components/ui/Button.js';
import {Input,Textarea} from '../../../ui/components/ui/Field.js';
import {Switch} from '../../../ui/components/ui/Switch.js';
import {Modal} from '../../../ui/components/ui/Modal.js';
import {ApiError,json} from '../../client/request.js';
import type {WorldDetail,WorldPatch} from './api/worlds.js';
import {parseTags} from './management.js';
import styles from './WorldDetailPage.module.css';
type Props={world:WorldDetail;onSaved:(world:WorldDetail)=>void};
const draftOf=(world:WorldDetail)=>({name:world.name,tags:world.tags.join('，'),coverMosaicEnabled:world.coverMosaicEnabled});
export function WorldMetadataForm(props:Props){
  return <WorldForm {...props} kind="metadata"/>;}
export function WorldDefaultsForm(props:Props){
  return <WorldForm {...props} kind="defaults"/>;}
function WorldForm({world,onSaved,kind}:Props&{kind:'metadata'|'defaults'}){
 const notify=useNotify();
  const {t} = useTranslation('worlds');
 const [baseline,setBaseline]=useState(world),[draft,setDraft]=useState(()=>draftOf(world)),[busy,setBusy]=useState(false),[conflict,setConflict]=useState(false),[reloadConfirm,setReloadConfirm]=useState(false);
 const pending=useRef(false),dirty=JSON.stringify(draft)!==JSON.stringify(draftOf(baseline));
 useEffect(()=>{if(!dirty){setBaseline(world);setDraft(draftOf(world));}},[world,dirty]);
 useEffect(()=>{if(!dirty)return;const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue='';};window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn);},[dirty]);
 const change=(value:Partial<typeof draft>)=>{setDraft(current=>({...current,...value}));};
 async function save(){
  if(pending.current||!dirty)return;
  const patch:WorldPatch={};
  if(kind==='metadata'){
   if(!draft.name.trim()){notify({error:t('enterAWorldName')});return;}
   if(draft.name.trim()!==baseline.name)patch.name=draft.name.trim();
   const tags=parseTags(draft.tags);if(JSON.stringify(tags)!==JSON.stringify(baseline.tags))patch.tags=tags;
  }else{
   if(draft.coverMosaicEnabled!==baseline.coverMosaicEnabled)patch.coverMosaicEnabled=draft.coverMosaicEnabled;
  }
  if(!Object.keys(patch).length){setDraft(draftOf(baseline));return;}
  pending.current=true;setBusy(true);
  try{const {item}=await requestWorldDetail('/worlds/'+encodeURIComponent(world.id),{method:'PATCH',body:json({...patch,expectedRevision:baseline.revision})});setBaseline(item);setDraft(draftOf(item));setConflict(false);onSaved(item);notify({key:'worlds:saved'});}
  catch(reason){notify({error:reason instanceof Error?reason:t('couldNotSave')});if(reason instanceof ApiError&&reason.errorCode==='WORLD_REVISION_CONFLICT')setConflict(true);}
  finally{pending.current=false;setBusy(false);}
 }
 async function reload(){
  if(pending.current)return;pending.current=true;setBusy(true);
  try{const {item}=await requestWorldDetail('/worlds/'+encodeURIComponent(world.id));setBaseline(item);setDraft(draftOf(item));onSaved(item);setConflict(false);setReloadConfirm(false);}
  catch(reason){notify({error:reason instanceof Error?reason:t('couldNotLoad')});}
  finally{pending.current=false;setBusy(false);}
 }
 return <div className="business-form">
  {kind==='metadata'?<div className="editor-form">
   <label>{t('worldName')}<Input value={draft.name} disabled={busy} onChange={e=>change({name:e.target.value})}/></label>
   <label>{t('tags')}<Textarea value={draft.tags} disabled={busy} onChange={e=>change({tags:e.target.value})} rows={2} placeholder={t('separateWithCommasOrLineBreaks')}/></label>
  </div>:<>
   <div className={styles.displaySetting}><label htmlFor="world-cover-mosaic">{t('coverMosaic')}</label><Switch id="world-cover-mosaic" checked={draft.coverMosaicEnabled} disabled={busy} label={t('coverMosaic')} onChange={coverMosaicEnabled=>change({coverMosaicEnabled})}/></div>
  </>}

  <div className="actions"><Button variant="primary" loading={busy} disabled={!dirty} onClick={()=>void save()}>{t(kind==='metadata'?'worlds:saveMetadata':'worlds:saveConfiguration')}</Button>{dirty&&<Button disabled={busy} variant="ghost" onClick={()=>setReloadConfirm(true)}>{t('discardAndReload')}</Button>}{conflict&&!dirty&&<Button onClick={()=>setReloadConfirm(true)}>{t('reload')}</Button>}</div>
  {reloadConfirm&&<Modal title={t('reloadWorldConfiguration')} onBeforeClose={()=>!pending.current} onClose={()=>setReloadConfirm(false)} footer={<><Button disabled={busy} onClick={()=>setReloadConfirm(false)}>{t('keepEditing')}</Button><Button variant="primary" loading={busy} onClick={()=>void reload()}>{t('discardChangesAndLoad')}</Button></>}><p>{t('discardLocalChangesToThisFormAnd')}</p></Modal>}
 </div>;
}
