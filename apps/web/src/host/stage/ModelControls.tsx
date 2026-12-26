import {PresetSelect} from './PresetSelect.js';
import {useState} from 'react';
import {useTranslation} from 'react-i18next';
import {useManagement} from '../controls/management/ManagementData.js';
import {usePagedResource,useResource} from '../controls/management/data.js';
import {ComposerThinkingPopover,type ModelChoice} from './ComposerThinkingPopover.js';
import type {ThinkingLevel} from '../client/model-types.js';
import type {SessionRuntimeView} from '@sillyrealms/contracts/session';
import styles from '../../ui/styles/Sessions.module.css';

type Rect={x:number;y:number;width:number;height:number};
export function ModelControls({rect,session,patch,disabled}:{
  rect:Rect|null;session:SessionRuntimeView;patch:(change:object)=>Promise<boolean>;disabled:boolean
}){
  const {t}=useTranslation();
  const {modelsRevision}=useManagement();
  const models=usePagedResource<ModelChoice>('/api-model-configs/options/text?limit=100&identity=1',modelsRevision,true);
  const choices=models.page?.items??[];
  const selected=session.runtimeConfig.apiModelConfigId;
  const detail=useResource<{name:string;thinkingLevels:ThinkingLevel[]}>(selected?'/api-model-configs/'+encodeURIComponent(selected)+'/selection':null,modelsRevision);
  const [saving,setSaving]=useState(false);
  async function save(change:object){
    setSaving(true);
    try{return await patch(change);}finally{setSaving(false);}
  }
  if(!rect)return null;

  const current=choices.find(item=>item.id===selected);
  const name=current?.name??detail.value?.name??t(models.loading?'common:loading':choices.length?'sessions:chooseModel':'sessions:noTextModels');
  return <div className={styles.modelSelect} style={{left:rect.x,top:rect.y,width:rect.width,height:rect.height}}>
    <PresetSelect value={session.effectiveAgentId} disabled={disabled||saving}
      onChange={agentId=>void save({expectedAgentId:session.runtimeConfig.agentId,agentId})}/>
    <ComposerThinkingPopover choices={choices} selected={selected} name={name}
      levels={detail.value?.thinkingLevels??[]} level={session.runtimeConfig.thinkingLevel??null}
      disabled={disabled||models.loading||(!choices.length&&!models.error&&!detail.error)} saving={saving}
      loadingLevels={detail.loading} onEditDepth={()=>{}}
      retry={models.error?models.reload:detail.error?detail.reload:undefined}
      onSelect={id=>save({apiModelConfigId:id,expectedModelConfigId:selected})}
      onDepth={level=>selected?save({expectedModelConfigId:selected,thinkingLevel:level}):Promise.resolve(false)}/>
  </div>;
}
