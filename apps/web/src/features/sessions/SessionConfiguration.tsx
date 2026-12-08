import {SelectField} from '../../components/ui/SelectField';
import {Input,Textarea} from '../../components/ui/Field';
import {useNotify} from '../../components/ui/Notifications';
import {ErrorNotice} from '../../app/ui';
import {errorKey} from '../../i18n/errors.ts';
import {useTranslation} from 'react-i18next';
import {i18n} from '../../i18n/instance.ts';
import {useRef,useState} from 'react';
import {useManagement} from '../../app/ManagementData';
import {usePresetStore} from '../presets/PresetStore';
import {usePagedResource} from '../../data';
import {supportsTextBinding, type ModelConfig} from '../models/types';
import type {Session} from './types';
import {presetLabel} from './preset-label';
import {SessionSettingsDialog} from './SessionSettingsDialog';
import {updateSession,type SessionPatch} from './client';

type Props={session:Session;disabled:boolean;onClose:()=>void;onSaved:(session:Session)=>void};
export function SessionConfiguration(props:Props){
 const notify=useNotify();
  useTranslation();
  const {session}=props,{modelsRevision,refreshSessions}=useManagement(),presets=usePresetStore();
  const models=usePagedResource<ModelConfig>('v1/api-model-configs?limit=100',modelsRevision,true);
  const config=session.runtimeConfig;
  const [replyPreset,setReplyPreset]=useState(config.replyAssistPresetId);
  const [goal,setGoal]=useState(config.replyAssistGoal);
  const [title,setTitle]=useState(session.title??''),[preset,setPreset]=useState(config.narrativePresetId),[model,setModel]=useState(config.apiModelConfigId??'');
  const [font,setFont]=useState(config.fontSize),[saving,setSaving]=useState(false);
  const [speechBinding,setSpeechBinding]=useState(config.tts);
  const speechModel=speechBinding?.modelConfigId??'';
  const [voice,setVoice]=useState(config.tts?.voiceId??'');
  const [extensions,setExtensions]=useState(config.tts?.extensions?JSON.stringify(config.tts.extensions,null,2):'');
  const speechModels=(models.page?.items??[]).filter(item=>item.taskTags?.includes('text-to-speech'));
  const missingSpeechModel=speechBinding&&!models.loading&&!speechModels.some(item=>
    item.id===speechModel && item.providerId===speechBinding.providerId && item.modelId===speechBinding.modelId);
  const pending=useRef(false);
  const save=async()=>{
    if(pending.current)return;
    const patch:SessionPatch={};
    const changes:Partial<Session['runtimeConfig']>={};
    if(replyPreset!==config.replyAssistPresetId)changes.replyAssistPresetId=replyPreset;
    if(goal!==config.replyAssistGoal)changes.replyAssistGoal=goal;
    if((title.trim()||null)!==session.title)patch.title=title.trim()||null;
    if(preset!==config.narrativePresetId)changes.narrativePresetId=preset;
    if((model||null)!==config.apiModelConfigId)changes.apiModelConfigId=model||null;
    if(speechBinding) {
      let extra;
      if(extensions.trim()) {
        try {
          extra=JSON.parse(extensions);
          if(!extra || typeof extra!=='object' || Array.isArray(extra))throw Error();
        } catch {notify({error:'sessions:ttsInvalidOptions'});return;}
      }
      const tts={modelConfigId:speechBinding.modelConfigId,providerId:speechBinding.providerId,modelId:speechBinding.modelId,
        ...(voice.trim() && {voiceId:voice.trim()}),...(extra && {extensions:extra})};
      if(JSON.stringify(tts)!==JSON.stringify(config.tts))changes.tts=tts;
    } else if(config.tts) changes.tts=null;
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
  const modelOptions=(models.page?.items??[]).filter(supportsTextBinding).map(item=>({id:item.id,name:item.name,modelId:item.modelId}));
  if(config.apiModelConfigId&&!models.page?.items.some(item=>item.id===config.apiModelConfigId))modelOptions.unshift({id:config.apiModelConfigId,name:i18n.t("sessions:currentModel"),modelId:''});
  return <>
    {presets.error&&<ErrorNotice message={presets.error}/>}
    {presets.replyCatalog.error&&<ErrorNotice message={presets.replyCatalog.error}/>}
    {models.error&&<ErrorNotice message={models.error}/>}
    <SessionSettingsDialog goal={goal} onGoalChange={setGoal} title={title} preset={preset} model={model} presets={presetOptions} models={modelOptions}
    narrativeLabel={presetLabel('narrativePreset',presets.presets.find(item=>item.id===preset))}
    replyLabel={presetLabel('assistPreset',presets.replyPresets.find(item=>item.id===(replyPreset??presets.replyDefaultId)))}
    replyPreset={replyPreset} replyPresets={replyOptions} onReplyPresetChange={setReplyPreset}
    fontSize={font} saving={saving} disabled={saving||props.disabled} canSave={!saving&&!props.disabled&&!!preset}
    onTitleChange={setTitle} onPresetChange={setPreset} onModelChange={setModel}
    speechSettings={<fieldset className="host-settings-fields">
      <legend>{i18n.t('sessions:tts')}</legend>
      <SelectField label={i18n.t('sessions:ttsModel')} value={missingSpeechModel?'stale:'+speechModel:speechModel} disabled={saving||props.disabled||models.loading}
        onChange={e=>{
          const m=speechModels.find(item=>item.id===e.target.value);
          setSpeechBinding(m?{modelConfigId:m.id,providerId:m.providerId,modelId:m.modelId}:null);
          setVoice('');setExtensions('');
        }}>
        <option value="">{i18n.t('sessions:ttsOff')}</option>
        {missingSpeechModel&&<option disabled value={'stale:'+speechModel}>{i18n.t('sessions:ttsUnavailable',{model:speechBinding.modelId})}</option>}
        {speechModels.map(m=><option key={m.id} value={m.id}>{m.name} · {m.modelId}</option>)}
      </SelectField>
      {speechModel&&<>
        <label>{i18n.t('sessions:ttsVoice')}<Input value={voice} disabled={saving||props.disabled} onChange={e=>setVoice(e.target.value)}/></label>
        <details><summary>{i18n.t('sessions:ttsAdvanced')}</summary>
          <label>{i18n.t('sessions:ttsExtensions')}<Textarea value={extensions} disabled={saving||props.disabled} onChange={e=>setExtensions(e.target.value)}/></label>
        </details>
      </>}
    </fieldset>}
    onFontSizeChange={setFont}
    onCancel={()=>{if(pending.current)return;props.onClose();}}
    onSave={()=>void save()}/>
  </>;
}
