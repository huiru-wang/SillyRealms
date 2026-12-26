import {useNotify} from '../../../ui/components/ui/Notifications.js';
import {errorKey} from '../../../ui/i18n/errors.js';
import {useTranslation} from 'react-i18next';
import {i18n} from '../../../ui/i18n/instance.js';
import {Input} from '../../../ui/components/ui/Field.js';
import {world as worlds} from '../../client/world.js';
import {useId,useRef,useState} from 'react';
import {useNavigate} from 'react-router-dom';
import {Button} from '../../../ui/components/ui/Button.js';
import {Modal} from '../../../ui/components/ui/Modal.js';
import {client} from '../../client/request.js';
import {useManagement} from '../../controls/management/ManagementData.js';
import type {WorldDetail as WorldChoice} from './api/worlds.js';

import {initialSessionSelection,openingCharacters} from './creation.js';
import {WorldAssetImage} from './world-assets.js';
import worldStyles from './WorldDetailPage.module.css';
export function CreateSessionDialog({onClose,world,worldContext}:{onClose:()=>void;world:WorldChoice;worldContext:{characterId:string;openingId:string;openingName:string}}){
  useTranslation();
 const notify=useNotify();
 const navigate=useNavigate(),{refreshSessions}=useManagement();
 const {opening,character}=initialSessionSelection(world,worldContext.characterId,worldContext.openingId);
 const titleId=useId();
 const [title,setTitle]=useState(worldContext.openingName),worldId=world.id;
 const [busy,setBusy]=useState(false),pending=useRef(false);
 const selectedOpening=world.openings.find(item=>item.id===opening);
 const selectedRole=openingCharacters(world.characters,selectedOpening).find(role=>role.id===character);
 const lockedPairUnavailable=!selectedRole;
 const valid=!!selectedOpening&&!!selectedRole;
 const submit=async()=>{
  if(!valid||pending.current)return;pending.current=true;setBusy(true);
  try{
   const result=await worlds(client).start(worldId,character,opening,title);
   refreshSessions();onClose();navigate('/sessions/'+encodeURIComponent(result.sessionId));
  }catch(reason){notify({error:errorKey(reason,"common:createFailed")});}
  finally{pending.current=false;setBusy(false);}
 };
 return <Modal title={i18n.t("sessions:create")} onBeforeClose={()=>!pending.current} onClose={onClose} footer={<><Button disabled={busy} onClick={onClose}>{i18n.t("common:cancel")}</Button><Button variant="primary" disabled={!valid} loading={busy} onClick={()=>void submit()}>{i18n.t("sessions:create")}</Button></>}>
  <dl className={worldStyles.startSummary}>
   <div><dt>{i18n.t("sessions:currentOpening")}</dt><dd>{worldContext.openingName}</dd></div>
   <div><dt>{i18n.t("sessions:playAs")}</dt><dd><span className={worldStyles.startAvatar} aria-hidden="true"><WorldAssetImage worldId={worldId} source={selectedRole?.avatar}/></span><span>{selectedRole?.name??"—"}</span></dd></div>
   <div><dt><label htmlFor={titleId}>{i18n.t('sessions:title')}</label></dt>
    <dd><Input id={titleId} value={title} disabled={busy} onChange={e=>setTitle(e.target.value)}/></dd></div>
  </dl>
  <p role={lockedPairUnavailable?"alert":undefined}>{i18n.t(lockedPairUnavailable?"sessions:reselectOpeningRole":"sessions:openingConfirmation")}</p>
 </Modal>;
}
