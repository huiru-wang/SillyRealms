import {i18n} from '../../i18n/instance.ts';
import {createContext,useCallback,useContext,useEffect,useMemo,useRef,useState,type ReactNode} from 'react';
import {api,ApiError,json} from '../../api';
import {usePagedResource} from '../../data';
import {useManagement} from '../../app/ManagementData';
import type {PresetType,PresetDetail,PresetInput,PresetSummary,WebPreset} from './types';
import {fromServer,getPresetValidationError,presetInput,presetsByLastUpdate} from './adapter';
export {getPresetValidationError} from './adapter';
const clone=<T,>(value:T):T=>structuredClone(value);
type State={savedById:Record<string,WebPreset>;draftById:Record<string,WebPreset>;conflicts:Record<string,boolean>};
const initial:State={savedById:{},draftById:{},conflicts:{}};
function useStore(){
 const {settings,saveSettings}=useManagement();
 const catalog=usePagedResource<PresetSummary>('v1/presets?type=narrative&limit=100',0,true);
 const [state,setState]=useState<State>(initial),[busy,setBusy]=useState(false);
 const [detailErrors,setDetailErrors]=useState<Record<string,Error|string>>({}),[detailsLoading,setDetailsLoading]=useState<Record<string,boolean>>({});
 const current=useRef(state),pending=useRef(false),requests=useRef(new Map<string,Promise<void>>());current.current=state;
 const change=useCallback((fn:(s:State)=>State)=>{const next=fn(current.current);current.current=next;setState(next);},[]);
 const loadDetail=useCallback((id:string,discard=false):Promise<void>=>{
  if(!discard&&current.current.draftById[id])return Promise.resolve();
  const running=requests.current.get(id);if(running)return running;
  setDetailsLoading(s=>({...s,[id]:true}));setDetailErrors(s=>({...s,[id]:''}));
  const task=api<{item:PresetDetail}>('v1/presets/'+encodeURIComponent(id)).then(({item})=>{
   if (requests.current.get(id) !== task) return;
   const value=fromServer(item);
   change(s=>({...s,savedById:{...s.savedById,[id]:value},draftById:{...s.draftById,[id]:clone(value)},conflicts:{...s.conflicts,[id]:false}}));
  }).catch(error=>{if(requests.current.get(id)!==task)return;setDetailErrors(s=>({...s,[id]:error instanceof Error?error:i18n.t('presets:couldNotLoadPreset')}));})
   .finally(()=>{if(requests.current.get(id)!==task)return;requests.current.delete(id);setDetailsLoading(s=>({...s,[id]:false}));});
  requests.current.set(id,task);return task;
 },[change]);
 const mutate=async<T,>(fn:()=>Promise<T>):Promise<T>=>{
  if(pending.current)throw Error(i18n.t('presets:savingPleaseWait'));pending.current=true;setBusy(true);
  try{return await fn();}finally{pending.current=false;setBusy(false);}
 };
 const insert=(item:PresetDetail)=>{const p=fromServer(item);change(s=>({...s,savedById:{...s.savedById,[p.id]:p},draftById:{...s.draftById,[p.id]:clone(p)}}));catalog.reload();return p.id;};
 const availableName=(base:string,type:PresetType)=>{
  const names=new Set([...(catalog.page?.items??[]).map(p=>p.name),...Object.values(current.current.savedById).filter(p=>p.type===type).map(p=>p.name)]);
  let name=base,index=1;while(names.has(name))name=base+' ('+(index++)+')';return name;
 };
 const createPreset=(type:PresetType)=>mutate(async()=>{
  const defaults=await api<{item:PresetInput}>('v1/presets/default?type='+type);
  const {item}=await api<{item:PresetDetail}>('v1/presets',{method:'POST',body:json({...defaults.item,name:availableName(i18n.t('presets:untitledPreset'),type)})});return insert(item);
 });
 const getDefaultPrompt=async(nodeId:string,type:PresetType)=>{
  const {item}=await api<{item:PresetInput}>('v1/presets/default?type='+type);
  const node=item.config.nodes.find(node=>node.id===nodeId);if(!node || node.kind === 'context')throw Error(i18n.t('presets:defaultPromptNotFound'));return node.prompt;
 };
 const importPreset=(text:string)=>mutate(async()=>insert((await api<{item:PresetDetail}>('v1/presets/import',{method:'POST',body:text})).item));
 const savePreset=(id:string)=>mutate(async()=>{
  const submitted=clone(current.current.draftById[id]);const error=getPresetValidationError(submitted);if(error)throw Error(error);
  try{
   const {item}=await api<{item:PresetDetail}>('v1/presets/'+encodeURIComponent(id),{method:'PATCH',body:json({...presetInput(submitted),expectedRevision:submitted.revision})});
   const saved=fromServer(item);
   change(s=>({...s,savedById:{...s.savedById,[id]:saved},draftById:{...s.draftById,[id]:JSON.stringify(s.draftById[id])===JSON.stringify(submitted)?clone(saved):{...s.draftById[id],revision:saved.revision}},conflicts:{...s.conflicts,[id]:false}}));
   catalog.reload();return true;
  }catch(error){if(error instanceof ApiError&&error.errorCode==='PRESET_REVISION_CONFLICT')change(s=>({...s,conflicts:{...s.conflicts,[id]:true}}));throw error;}
 });
 const duplicatePreset=(id:string)=>mutate(async()=>{
  const p=current.current.draftById[id];const error=getPresetValidationError(p);if(error)throw Error(error);
  return insert((await api<{item:PresetDetail}>('v1/presets',{method:'POST',body:json({...presetInput(p),name:availableName(i18n.t('presets:copyName',{name:p.name}),p.type)})})).item);
 });
 const deletePreset=(id:string)=>mutate(async()=>{
    await api('v1/presets/'+encodeURIComponent(id),{method:'DELETE'});
  change(s=>{const saved={...s.savedById},draft={...s.draftById};delete saved[id];delete draft[id];return {...s,savedById:saved,draftById:draft};});catalog.reload();
 });
 const setDefaultPreset=(id:string)=>mutate(()=>saveSettings({defaultPresetId:id}));
 const editPreset=(id:string,fn:(p:WebPreset)=>WebPreset)=>change(s=>({...s,draftById:{...s.draftById,[id]:fn(clone(s.draftById[id]))}}));
 const revertPreset=(id:string)=>change(s=>({...s,draftById:{...s.draftById,[id]:clone(s.savedById[id])}}));
 const isDirty=(id:string)=>JSON.stringify(state.draftById[id])!==JSON.stringify(state.savedById[id]);
 function refreshImported(ids: string[]) {
  if (!ids.length) return;
  catalog.reload();
  const next = {...current.current, savedById:{...current.current.savedById},
    draftById:{...current.current.draftById}, conflicts:{...current.current.conflicts}};
  for (const id of ids) {
   if (isDirty(id)) {
    next.conflicts[id] = true;
    continue;
   }
   requests.current.delete(id);
   delete next.savedById[id];
   delete next.draftById[id];
   delete next.conflicts[id];
  }
  setDetailsLoading(previous => ({...previous,...Object.fromEntries(ids.map(id=>[id,false]))}));
  change(() => next);
 }
 const dirty=Object.keys(state.draftById).some(isDirty);
 useEffect(()=>{if(!dirty)return;const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue='';};window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn);},[dirty]);
 const sortedPresets=useMemo(
  ()=>presetsByLastUpdate(catalog.page?.items??[]),
  [catalog.page],
 );
 return {...state,sortedPresets,presets:catalog.page?.items??[],defaultPresetId:settings.value?.item.defaultPresetId??null,
  loading:catalog.loading,error:catalog.error,busy,reload:catalog.reload,loadDetail,detailErrors,detailsLoading,
  getDefaultPrompt,refreshImported,importPreset,createPreset,savePreset,duplicatePreset,deletePreset,setDefaultPreset,editPreset,revertPreset,isDirty};
}
const Context=createContext<ReturnType<typeof useStore>|null>(null);
export function PresetProvider({children}:{children:ReactNode}){
  const store=useStore();return <Context.Provider value={store}>{children}</Context.Provider>;}
export function usePresetStore(){const value=useContext(Context);if(!value)throw Error('Missing preset provider');return value;}
