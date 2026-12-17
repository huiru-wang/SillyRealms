import {PresetSelect} from '../presets/PresetSelect';
import {readSession} from './client';
import {useNotify} from '../../components/ui/Notifications';
import {errorKey} from '../../i18n/errors.ts';
import {useTranslation} from 'react-i18next';
import {i18n} from '../../i18n/instance.ts';
import {randomId} from '../../random-id';
import {useRef,useState} from 'react';
import {useNavigate} from 'react-router-dom';
import {Button} from '../../components/ui/Button';
import {Modal} from '../../components/ui/Modal';
import {api,ApiError,json} from '../../api';
import {useManagement} from '../../app/ManagementData';
import type {WorldDetail as WorldChoice} from '../worlds/api/worlds';
import type {Session} from './types';
import {initialSessionSelection,openingCharacters} from './creation';
import {WorldAssetImage} from '../../world-assets';
import worldStyles from '../worlds/WorldDetailPage.module.css';
export function CreateSessionDialog({onClose,world,worldContext}:{onClose:()=>void;world:WorldChoice;worldContext:{characterId:string;openingId:string;openingName:string}}){
  useTranslation();
 const notify=useNotify();
 const navigate=useNavigate(),{refreshSessions}=useManagement();
 const {opening,character}=initialSessionSelection(world,worldContext.characterId,worldContext.openingId);
 const title=worldContext.openingName,worldId=world.id;
 const [agentId,setAgentId]=useState<string>();
 const [busy,setBusy]=useState(false),pending=useRef(false);
 const creationRequest=useRef<{key:string;id:string}|null>(null);
 const selectedOpening=world.openings.find(item=>item.id===opening);
 const selectedRole=openingCharacters(world.characters,selectedOpening).find(role=>role.id===character);
 const lockedPairUnavailable=!selectedRole;
 const valid=!!selectedOpening&&!!selectedRole;
 const submit=async()=>{
  if(!valid||pending.current)return;pending.current=true;setBusy(true);
  const input={worldId,...(agentId?{runtimeConfig:{agentId}}:{}),openingId:opening,userCharacterId:character,...(title.trim()?{title:title.trim()}: {})};
  const key=JSON.stringify(input);
  if(creationRequest.current?.key!==key)creationRequest.current={key,id:randomId()};
  const body={...input,id:creationRequest.current.id};
  try{
   let result:{item:Session};
   try{result=await api<{item:Session}>('v1/sessions',{method:'POST',body:json(body)});}
   catch(reason){
    if(!(reason instanceof ApiError)||!['SERVER_UNAVAILABLE','INVALID_RESPONSE','RESOURCE_CONFLICT'].includes(reason.errorCode))throw reason;
    const recovered=await readSession(body.id).catch(()=>null);
    if(!recovered||recovered.item.worldId!==body.worldId||recovered.item.userCharacterId!==body.userCharacterId||recovered.item.runtimeConfig.openingId!==body.openingId||(agentId&&recovered.item.runtimeConfig.agentId!==agentId)||!recovered.item.tipEntryId)throw reason;
    result=recovered;
   }
   refreshSessions();onClose();navigate('/sessions/'+encodeURIComponent(result.item.id));
  }catch(reason){notify({error:errorKey(reason,"common:createFailed")});}
  finally{pending.current=false;setBusy(false);}
 };
 return <Modal title={i18n.t("sessions:create")} onBeforeClose={()=>!pending.current} onClose={onClose} footer={<><Button disabled={busy} onClick={onClose}>{i18n.t("common:cancel")}</Button><Button variant="primary" disabled={!valid} loading={busy} onClick={()=>void submit()}>{i18n.t("sessions:create")}</Button></>}>
  <dl className={worldStyles.startSummary}>
   <div><dt>{i18n.t("sessions:currentOpening")}</dt><dd>{worldContext.openingName}</dd></div>
   <div><dt>{i18n.t("sessions:playAs")}</dt><dd><span className={worldStyles.startAvatar} aria-hidden="true"><WorldAssetImage worldId={worldId} source={selectedRole?.avatar}/></span><span>{selectedRole?.name??"—"}</span></dd></div>
  </dl><div className="sr-field"><span className="sr-field-caption">{i18n.t("presets:preset")}</span><PresetSelect value={agentId} onChange={setAgentId} disabled={busy}/></div><p role={lockedPairUnavailable?"alert":undefined}>{i18n.t(lockedPairUnavailable?"sessions:reselectOpeningRole":"sessions:openingConfirmation")}</p>
 </Modal>;
}
