import {PresetSelect} from '../features/presets/PresetSelect';
import {useEffect, useEffectEvent, useLayoutEffect, useRef, useState} from 'react';
import {useTranslation} from 'react-i18next';
import {useManagement} from '../app/ManagementData';
import {usePagedResource,useResource} from '../data';
import {ComposerThinkingPopover,type ModelChoice} from './ComposerThinkingPopover';
import type {ModelConfig,ThinkingLevel} from '../features/models/types';
import {ApiError} from '../api';
import {useNotify} from '../components/ui/Notifications';
import {readSession,updateSession,type SessionPatch} from '../features/sessions/client';
import type {Session} from '../features/sessions/types';
import styles from '../features/sessions/Sessions.module.css';

type Rect = {x:number; y:number; width:number; height:number};

export function ComposerModelSelect({port, ready, session, onSaved, disabled}: {
  port: MessagePort | null; ready: boolean; session: Session; disabled: boolean; onSaved: (session:Session)=>void;
}) {
  const {t} = useTranslation();
  const notify = useNotify();
  const {modelsRevision, settings} = useManagement();
  const defaultId = settings.value?.item.defaultApiModelConfigId;
  const models = usePagedResource<ModelChoice>('v1/api-model-configs/options/text?limit=100&identity=1',modelsRevision,true);
  const choices = models.page?.items ?? [];
  const selected = session.runtimeConfig.apiModelConfigId;
  const detail=useResource<{item:ModelConfig & {thinkingLevels:ThinkingLevel[]}}>(selected?'v1/api-model-configs/'+encodeURIComponent(selected):null,modelsRevision);
  const activeRequest=useRef<AbortController|null>(null);
  useEffect(()=>()=>activeRequest.current?.abort(),[session.id]);
  const [rect,setRect] = useState<Rect|null>(null);
  const [saving,setSaving] = useState(false);
  const [editingDepth,setEditingDepth] = useState(false);
  const pending = useRef(false);
  const selectedId = choices.find(item=>item.id===selected)?.id ?? '';
  const [filling,setFilling] = useState(false);
  const available = !saving && !editingDepth && !filling && !!selectedId;
  const fillId = ready && !disabled && selected === null && !models.loading && !models.error
    ? (choices.find(item => item.id === defaultId) ?? choices[0])?.id : undefined;
  const filled = useEffectEvent(onSaved);
  useEffect(() => {
    if (!fillId) { setFilling(false); return; }
    const controller = new AbortController();
    setFilling(true);
    void updateSession(session.id, {onlyIfModelUnset:true, runtimeConfig:{apiModelConfigId:fillId}}, controller.signal)
      .then(item => { if (!controller.signal.aborted) filled(item); })
      .catch(error => { if (!controller.signal.aborted) notify({error}); })
      .finally(() => { if (!controller.signal.aborted) setFilling(false); });
    return () => controller.abort();
  },[session.id,fillId,notify]);
  useLayoutEffect(() => {
    if (!port) return;
    function position({data}:MessageEvent) {
      if (data?.type !== 'model-anchor') return;
      const r = data.rect;
      setRect(r && [r.x,r.y,r.width,r.height].every(Number.isFinite) && r.x>=0 && r.y>=0 &&
        r.width>=24 && r.width<=340 && r.height>=24 && r.height<=60 ? r : null);
    }
    port.addEventListener('message',position);
    port.postMessage({type:'model-locate'});
    return () => {port.removeEventListener('message',position); setRect(null);};
  },[port]);
  useLayoutEffect(() => {
    if (!port) return;
    const publish = () => port.postMessage({type:'model-availability',available});
    const listen = ({data}:MessageEvent) => {if (data?.type==='model-ready') publish();};
    port.addEventListener('message',listen);
    publish();
    return () => port.removeEventListener('message',listen);
  },[port,available]);
  async function save(patch:SessionPatch) {
    if (disabled || filling || pending.current) return false;
    const controller=new AbortController();
    activeRequest.current=controller;
    pending.current=true;
    setSaving(true);
    try {
      const item=await updateSession(session.id,patch,controller.signal);
      if(controller.signal.aborted)return false;
      onSaved(item);
      return true;
    } catch(error) {
      if(!controller.signal.aborted){
        notify({error});
        if(error instanceof ApiError && error.status===409){
          try {const {item}=await readSession(session.id,controller.signal);if(!controller.signal.aborted)onSaved(item);}
          catch(reason){if(!controller.signal.aborted)notify({error:reason});}
        }
      }
      return false;
    } finally {
      pending.current=false;
      if(!controller.signal.aborted)setSaving(false);
    }
  }
  if (!ready || !rect) return null;
  const current=choices.find(item=>item.id===selected);
  const name=current?.name??detail.value?.item.name??t(models.loading||filling?'common:loading':choices.length?'sessions:chooseModel':'sessions:noTextModels');
  return <div className={styles.modelSelect} style={{left:rect.x,top:rect.y,width:rect.width,height:rect.height}}>
    <PresetSelect composer value={session.runtimeConfig.agentId} disabled={disabled||saving||filling}
      onChange={agentId=>void save({expectedAgentId:session.runtimeConfig.agentId,runtimeConfig:{agentId}})}/>
    <ComposerThinkingPopover choices={choices} selected={selected} name={name}
      levels={detail.value?.item.thinkingLevels??[]} level={session.runtimeConfig.thinkingLevel??null}
      disabled={disabled||filling||models.loading||(!choices.length&&!models.error&&!detail.error)} saving={saving}
      loadingLevels={detail.loading} onEditDepth={setEditingDepth}
      retry={models.error?models.reload:detail.error?detail.reload:undefined}
      onSelect={id=>save({runtimeConfig:{apiModelConfigId:id}})}
      onDepth={level=>selected?save({expectedModelConfigId:selected,runtimeConfig:{thinkingLevel:level}}):Promise.resolve(false)}/>
  </div>;
}
