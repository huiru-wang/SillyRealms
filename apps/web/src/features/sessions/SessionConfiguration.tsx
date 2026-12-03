import {useNotify} from '../../components/ui/Notifications';
import {ErrorNotice} from '../../app/ui';
import {errorKey} from '../../i18n/errors.ts';
import {useTranslation} from 'react-i18next';
import {i18n} from '../../i18n/instance.ts';
import {useRef,useState} from 'react';
import {useManagement} from '../../app/ManagementData';
import {usePresetStore} from '../presets/PresetStore';
import {usePagedResource} from '../../data';
import type {ModelConfig} from '../models/types';
import type {Session} from './types';
import {presetLabel} from './preset-label';
import {SessionSettingsDialog} from './SessionSettingsDialog';
import {updateSession,type SessionPatch} from './client';

type Props={session:Session;disabled:boolean;onFontSize:(size:number)=>void;onClose:()=>void;onSaved:(session:Session)=>void};
export function SessionConfiguration(props:Props){
 const notify=useNotify();
  useTranslation();
  const {session}=props,{modelsRevision,refreshSessions}=useManagement(),presets=usePresetStore();
  const models=usePagedResource<ModelConfig>('v1/api-model-configs?limit=100',modelsRevision,true);
  const [baseline]=useState(session);
  const config=baseline.runtimeConfig;
  const [replyPreset,setReplyPreset]=useState(config.replyAssistPresetId);
  const [actionSuggestions,setActionSuggestions]=useState(config.actionSuggestions);
  const [goal,setGoal]=useState(config.replyAssistGoal);
  const [title,setTitle]=useState(session.title??''),[preset,setPreset]=useState(config.narrativePresetId),[model,setModel]=useState(config.apiModelConfigId??'');
  const [font,setFont]=useState(config.fontSize),[saving,setSaving]=useState(false);
  const pending=useRef(false);
  const save=async()=>{
    if(pending.current)return;
    const patch:SessionPatch={};
    const changes:Partial<Session['runtimeConfig']>={};
    if(actionSuggestions!==config.actionSuggestions)changes.actionSuggestions=actionSuggestions;
    if(replyPreset!==config.replyAssistPresetId)changes.replyAssistPresetId=replyPreset;
    if(goal!==config.replyAssistGoal)changes.replyAssistGoal=goal;
    if((title.trim()||null)!==baseline.title)patch.title=title.trim()||null;
    if(preset!==config.narrativePresetId)changes.narrativePresetId=preset;
    if((model||null)!==config.apiModelConfigId)changes.apiModelConfigId=model||null;
    if(font!==config.fontSize)changes.fontSize=font;
    if(Object.keys(changes).length)patch.runtimeConfig=changes;
    if(Object.keys(patch).length&&props.disabled){notify({error:'sessions:waitToConfigure'});return;}
    if(!preset){notify({error:'sessions:choosePreset'});return;}
    pending.current=true;setSaving(true);
    try{
      if(Object.keys(patch).length){const updated=await updateSession(session.id,patch);props.onSaved(updated);refreshSessions();}
      props.onClose();
    }catch(reason){notify({error:errorKey(reason,"sessions:settingsSaveFailed")});}
    finally{pending.current=false;setSaving(false);}
  };
  const presetOptions=presets.presets.map(item=>({id:item.id,name:item.name}));
  if(!presetOptions.some(item=>item.id===config.narrativePresetId))presetOptions.unshift({id:config.narrativePresetId,name:i18n.t("sessions:currentPreset")});
  const replyOptions=presets.replyPresets.map(item=>({id:item.id,name:item.name}));
  if(config.replyAssistPresetId&&!replyOptions.some(item=>item.id===config.replyAssistPresetId)){
    replyOptions.unshift({id:config.replyAssistPresetId,name:i18n.t("sessions:currentPreset")});
  }
  const modelOptions=(models.page?.items??[]).map(item=>({id:item.id,name:item.name,modelId:item.modelId}));
  if(config.apiModelConfigId&&!modelOptions.some(item=>item.id===config.apiModelConfigId))modelOptions.unshift({id:config.apiModelConfigId,name:i18n.t("sessions:currentModel"),modelId:''});
  return <>
    {presets.error&&<ErrorNotice message={presets.error}/>}
    {presets.replyCatalog.error&&<ErrorNotice message={presets.replyCatalog.error}/>}
    {models.error&&<ErrorNotice message={models.error}/>}
    <SessionSettingsDialog actionSuggestions={actionSuggestions} onActionSuggestions={setActionSuggestions} goal={goal} onGoalChange={setGoal} title={title} preset={preset} model={model} presets={presetOptions} models={modelOptions}
    narrativeLabel={presetLabel('narrativePreset',presets.presets.find(item=>item.id===preset))}
    replyLabel={presetLabel('assistPreset',presets.replyPresets.find(item=>item.id===(replyPreset??presets.replyDefaultId)))}
    replyPreset={replyPreset} replyPresets={replyOptions} onReplyPresetChange={setReplyPreset}
    fontSize={font} saving={saving} disabled={saving||props.disabled} canSave={!saving&&!props.disabled&&!!preset}
    onTitleChange={setTitle} onPresetChange={setPreset} onModelChange={setModel}
    onFontSizeChange={value=>{setFont(value);props.onFontSize(value);}}
    onCancel={()=>{if(pending.current)return;props.onClose();}}
    onSave={()=>void save()}/>
  </>;
}
