import {useNotify} from '../../components/ui/Notifications';
import {ErrorNotice} from '../../app/ui';
import {errorKey} from '../../i18n/errors.ts';
import {useTranslation} from 'react-i18next';
import {i18n} from '../../i18n/instance.ts';
import {useRef,useState} from 'react';
import {useManagement} from '../../app/ManagementData';
import {usePresetStore} from '../presets/PresetStore';
import type {Session} from './types';
import {SessionSettingsDialog} from './SessionSettingsDialog';
import {updateSession,type SessionPatch} from './client';

type Props={session:Session;disabled:boolean;onClose:()=>void;onSaved:(session:Session)=>void};
export function SessionConfiguration(props:Props){
 const notify=useNotify();
  useTranslation();
  const {session}=props,{refreshSessions}=useManagement(),presets=usePresetStore();
  const config=session.runtimeConfig;
  const [goal,setGoal]=useState(config.replyAssistGoal);
  const [title,setTitle]=useState(session.title??''),[preset,setPreset]=useState(config.narrativePresetId);
  const [font,setFont]=useState(config.fontSize),[saving,setSaving]=useState(false);
  const pending=useRef(false);
  const save=async()=>{
    if(pending.current)return;
    const patch:SessionPatch={};
    const changes:Partial<Session['runtimeConfig']>={};
    if(goal!==config.replyAssistGoal)changes.replyAssistGoal=goal;
    if((title.trim()||null)!==session.title)patch.title=title.trim()||null;
    if(preset!==config.narrativePresetId)changes.narrativePresetId=preset;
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
  return <>
    {presets.error&&<ErrorNotice message={presets.error}/>}

    <SessionSettingsDialog goal={goal} onGoalChange={setGoal} title={title} preset={preset} presets={presetOptions}
    fontSize={font} saving={saving} disabled={saving||props.disabled} canSave={!saving&&!props.disabled&&!!preset}
    onTitleChange={setTitle} onPresetChange={setPreset}
    onFontSizeChange={setFont}
    onCancel={()=>{if(pending.current)return;props.onClose();}}
    onSave={()=>void save()}/>
  </>;
}
