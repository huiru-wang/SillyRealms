import {useNotify} from '../../components/ui/Notifications';
import {errorKey} from '../../i18n/errors.ts';
import {useTranslation} from 'react-i18next';
import {i18n} from '../../i18n/instance.ts';
import {randomId} from '../../random-id';
import {useEffect,useRef,useState} from 'react';
import {useNavigate} from 'react-router-dom';
import {Button} from '../../components/ui/Button';
import {SelectField} from '../../components/ui/SelectField';
import {Modal} from '../../components/ui/Modal';
import {api,ApiError,json} from '../../api';
import {usePagedResource,useResource} from '../../data';
import {ErrorNotice,Loading} from '../../app/ui';
import {useManagement} from '../../app/ManagementData';
import {usePresetStore} from '../presets/PresetStore';
import {supportsTextBinding, type ModelConfig} from '../models/types';
import type {WorldDetail as WorldChoice} from '../worlds/api/worlds';
import type {Session} from './types';
import {presetLabel} from './preset-label';
import {initialSessionSelection,openingCharacters} from './creation';
import {WorldAssetImage} from '../../world-assets';
import worldStyles from '../worlds/WorldDetailPage.module.css';
export function CreateSessionDialog({onClose,worldId,worldContext}:{onClose:()=>void;worldId:string;worldContext:{characterId:string;openingId:string;openingName:string}}){
  useTranslation();
 const notify=useNotify();
 const navigate=useNavigate(),{modelsRevision,refreshSessions}=useManagement(),presets=usePresetStore();
 const models=usePagedResource<ModelConfig>('v1/api-model-configs?limit=100',modelsRevision,true);
 const [character,setCharacter]=useState(''),[opening,setOpening]=useState(''),[preset,setPreset]=useState(''),[model,setModel]=useState('');
 const title=worldContext.openingName;
 const [replyPreset,setReplyPreset]=useState<string|null>(null);
 const world=useResource<{item:WorldChoice}>(worldId?'v1/worlds/'+encodeURIComponent(worldId):null);
 const [busy,setBusy]=useState(false),pending=useRef(false);
 const creationRequest=useRef<{key:string;id:string}|null>(null);
 useEffect(()=>{
  const item=world.value?.item;if(!item)return;
  const selection=initialSessionSelection(item,worldContext.characterId,worldContext.openingId);
  setOpening(selection.opening);setCharacter(selection.character);setPreset(selection.preset);setReplyPreset(selection.replyPreset);setModel(selection.model);
 },[world.value,worldContext.characterId,worldContext.openingId]);
 const openings=world.value?.item.openings??[];
 const selectedOpening=openings.find(item=>item.id===opening);
 const roles=openingCharacters(world.value?.item.characters??[],selectedOpening);
 const selectedRole=roles.find(role=>role.id===character);
 const lockedPairUnavailable=!!world.value && !world.loading &&
  !openingCharacters(world.value.item.characters,openings.find(item=>item.id===worldContext.openingId)).some(role=>role.id===worldContext.characterId);
 const selectedPreset=presets.presets.find(item=>item.id===preset);
 const narrativeLabel=presetLabel('narrativePreset',selectedPreset);
 const replyLabel=presetLabel('assistPreset',presets.replyPresets.find(item=>item.id===(replyPreset??presets.replyDefaultId)));
 const missingModel=selectedPreset&&!model&&!selectedPreset.apiModelConfigId;
 const valid=world.value?.item.id===worldId&&!!selectedOpening&&!!selectedRole&&!lockedPairUnavailable&&!!selectedPreset&&(model?!!models.page?.items.some(m=>m.id===model&&supportsTextBinding(m)):!!selectedPreset.apiModelConfigId);
 const submit=async()=>{
  if(!valid||pending.current)return;pending.current=true;setBusy(true);
  const input={worldId,openingId:opening,userCharacterId:character,runtimeConfig:{narrativePresetId:preset,apiModelConfigId:model||null,replyAssistPresetId:replyPreset},...(title.trim()?{title:title.trim()}: {})};
  const key=JSON.stringify(input);
  if(creationRequest.current?.key!==key)creationRequest.current={key,id:randomId()};
  const body={...input,id:creationRequest.current.id};
  try{
   let result:{item:Session};
   try{result=await api<{item:Session}>('v1/sessions',{method:'POST',body:json(body)});}
   catch(reason){
    if(!(reason instanceof ApiError)||!['SERVER_UNAVAILABLE','INVALID_RESPONSE','RESOURCE_CONFLICT'].includes(reason.errorCode))throw reason;
    const recovered=await api<{item:Session}>('v1/sessions/'+encodeURIComponent(body.id)).catch(()=>null);
    if(!recovered||recovered.item.worldId!==body.worldId||recovered.item.userCharacterId!==body.userCharacterId||recovered.item.runtimeConfig.narrativePresetId!==preset||recovered.item.runtimeConfig.apiModelConfigId!==body.runtimeConfig.apiModelConfigId||recovered.item.runtimeConfig.replyAssistPresetId!==replyPreset||!recovered.item.tipEntryId)throw reason;
    result=recovered;
   }
   refreshSessions();onClose();navigate('/sessions/'+encodeURIComponent(result.item.id));
  }catch(reason){notify({error:errorKey(reason,"common:createFailed")});}
  finally{pending.current=false;setBusy(false);}
 };
 return <Modal title={i18n.t("sessions:create")} onBeforeClose={()=>!pending.current} onClose={onClose} footer={<><Button disabled={busy} onClick={onClose}>{i18n.t("common:cancel")}</Button><Button variant="primary" disabled={!valid} loading={busy} onClick={()=>void submit()}>{i18n.t("sessions:create")}</Button></>}>
  <dl className={worldStyles.startSummary}>
   <div><dt>{i18n.t("sessions:currentOpening")}</dt><dd>{worldContext.openingName}</dd></div>
   <div><dt>{i18n.t("sessions:playAs")}</dt><dd><span className={worldStyles.startAvatar} aria-hidden="true"><WorldAssetImage worldId={worldId} source={selectedRole?.avatar}/></span><span>{selectedRole?.name??(lockedPairUnavailable?"—":i18n.t("sessions:loadingCharacters"))}</span></dd></div>
  </dl><p role={lockedPairUnavailable?"alert":undefined}>{i18n.t(lockedPairUnavailable?"sessions:reselectOpeningRole":"sessions:openingConfirmation")}</p>
    <div className="editor-form">
   <SelectField label={narrativeLabel} value={preset} disabled={busy} onChange={e=>setPreset(e.target.value)}><option value="">{i18n.t("sessions:choosePreset")}</option>{presets.presets.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</SelectField>
   <SelectField label={replyLabel} value={replyPreset??''} disabled={busy} onChange={e=>setReplyPreset(e.target.value||null)}>
    <option value="">{i18n.t("sessions:followAppDefault")}</option>
    {replyPreset&&!presets.replyPresets.some(p=>p.id===replyPreset)&&<option value={replyPreset}>{i18n.t('worlds:currentPresetListNotLoaded')}</option>}
    {presets.replyPresets.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
   </SelectField>
   <SelectField label={i18n.t("common:models")} clearLabel={i18n.t("sessions:clearSessionModel")} value={model} disabled={busy} onChange={e=>setModel(e.target.value)}><option value="">{i18n.t("sessions:followNarrativePreset")}</option>{models.page?.items.filter(supportsTextBinding).map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</SelectField>
  </div>
  {missingModel&&<ErrorNotice message="errors:codes.NARRATIVE_MODEL_NOT_CONFIGURED"/>}
  {(world.loading||models.loading||presets.loading)&&<Loading/>}
  {presets.replyCatalog.error&&<ErrorNotice message={presets.replyCatalog.error} onRetry={presets.replyCatalog.reload}/>}
  {world.error&&<ErrorNotice message={world.error} onRetry={world.reload}/>}{models.error&&<ErrorNotice message={models.error} onRetry={models.reload}/>}{presets.error&&<ErrorNotice message={presets.error} onRetry={presets.reload}/>}
 </Modal>;
}
