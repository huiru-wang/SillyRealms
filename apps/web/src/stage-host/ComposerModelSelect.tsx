import {useEffect, useEffectEvent, useLayoutEffect, useRef, useState} from 'react';
import {useTranslation} from 'react-i18next';
import {useManagement} from '../app/ManagementData';
import {usePagedResource} from '../data';
import {Select} from '../components/ui/Select';
import {useNotify} from '../components/ui/Notifications';
import {updateSession} from '../features/sessions/client';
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
  const models = usePagedResource<{id:string;name:string}>('v1/api-model-configs/options/text?limit=100',modelsRevision,true);
  const choices = models.page?.items ?? [];
  const selected = session.runtimeConfig.apiModelConfigId;
  const [rect,setRect] = useState<Rect|null>(null);
  const [saving,setSaving] = useState(false);
  const pending = useRef(false);
  const selectedId = choices.find(item=>item.id===selected)?.id ?? '';
  const [filling,setFilling] = useState(false);
  const available = !saving && !filling && !!selectedId;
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
  useEffect(() => {
    if (!port) return;
    const publish = () => port.postMessage({type:'model-availability',available});
    const listen = ({data}:MessageEvent) => {if (data?.type==='model-ready') publish();};
    port.addEventListener('message',listen);
    publish();
    return () => port.removeEventListener('message',listen);
  },[port,available]);
  async function select(id:string) {
    if (disabled || filling || pending.current || !choices.some(item=>item.id===id) || selected===id) return;
    pending.current = true;
    setSaving(true);
    try {onSaved(await updateSession(session.id,{runtimeConfig:{apiModelConfigId:id}}));}
    catch (error) {notify({error});}
    finally {pending.current=false;setSaving(false);}
  }
  if (!ready || !rect) return null;
  const style = {left:rect.x,top:rect.y,width:rect.width,height:rect.height};
  return <div className={styles.modelSelect} style={style}>
    {models.error ? <button type="button" title={models.error} onClick={models.reload}>{t('common:retry')}</button> :
      <Select variant="plain" align="end" aria-label={t('sessions:apiModel')}
        value={selectedId} disabled={disabled || saving || filling || models.loading || !choices.length}
        onChange={e=>void select(e.currentTarget.value)}>
        <option value="" disabled>{t(models.loading||filling?'common:loading':choices.length?'sessions:chooseModel':'sessions:noTextModels')}</option>
        {choices.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
      </Select>}
  </div>;
}
