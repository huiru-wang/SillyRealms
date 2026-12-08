import {useNotify} from '../../components/ui/Notifications';
import {errorKey} from '../../i18n/errors.ts';
import {useTranslation} from 'react-i18next';
import {i18n} from '../../i18n/instance.ts';
import {randomId} from '../../random-id';
import {useRef,useState} from 'react';
import {useNavigate} from 'react-router-dom';
import {Button} from '../../components/ui/Button';
import {SelectField} from '../../components/ui/SelectField';
import {Modal} from '../../components/ui/Modal';
import {api,ApiError,json} from '../../api';
import {usePagedResource} from '../../data';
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
export function CreateSessionDialog({onClose,world,worldContext}:{onClose:()=>void;world:WorldChoice;worldContext:{characterId:string;openingId:string;openingName:string}}){
  useTranslation();
 const notify=useNotify();
 const navigate=useNavigate(),{modelsRevision,refreshSessions}=useManagement(),presets=usePresetStore();
 const models=usePagedResource<ModelConfig>('v1/api-model-configs?limit=100',modelsRevision,true);
 const {opening,character}=initialSessionSelection(world,worldContext.characterId,worldContext.openingId);
 const [preset,setPreset]=useState(world.defaultPresetId??''),[model,setModel]=useState(world.defaultApiModelConfigId??'');
 const [replyPreset,setReplyPreset]=useState<string|null>(world.defaultReplyAssistPresetId);
 const title=worldContext.openingName,worldId=world.id;
 const [busy,setBusy]=useState(false),pending=useRef(false);
 const creationRequest=useRef<{key:string;id:string}|null>(null);
 const selectedOpening=world.openings.find(item=>item.id===opening);
 const selectedRole=openingCharacters(world.characters,selectedOpening).find(role=>role.id===character);
 const lockedPairUnavailable=!selectedRole;
 const selectedPreset=presets.presets.find(item=>item.id===preset);
 const narrativeLabel=presetLabel('narrativePreset',selectedPreset);
 const replyLabel=presetLabel('assistPreset',presets.replyPresets.find(item=>item.id===(replyPreset??presets.replyDefaultId)));
 const missingModel=selectedPreset&&!model&&!selectedPreset.apiModelConfigId;
 const valid=!!selectedOpening&&!!selectedRole&&!!selectedPreset&&(model?!!models.page?.items.some(m=>m.id===model&&supportsTextBinding(m)):!!selectedPreset.apiModelConfigId);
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
   <div><dt>{i18n.t("sessions:playAs")}</dt><dd><span className={worldStyles.startAvatar} aria-hidden="true"><WorldAssetImage worldId={worldId} source={selectedRole?.avatar}/></span><span>{selectedRole?.name??"—"}</span></dd></div>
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
  {(models.loading||presets.loading)&&<Loading/>}
  {presets.replyCatalog.error&&<ErrorNotice message={presets.replyCatalog.error} onRetry={presets.replyCatalog.reload}/>}
  {models.error&&<ErrorNotice message={models.error} onRetry={models.reload}/>}{presets.error&&<ErrorNotice message={presets.error} onRetry={presets.reload}/>}
 </Modal>;
}
