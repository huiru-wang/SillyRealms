import {worldProviderId} from '@sillyrealms/contracts/session-events';
import {useMemo,useState,useRef,useLayoutEffect,useSyncExternalStore,useCallback} from 'react';
import type {Json} from '@sillyrealms/contracts/stage';
import {useLive,useOwner,useRuntime,assetUrl} from './runtime.js';
import {services} from './services.js';
import {readRunField} from './run-state.js';
import type {SessionCommand,StateTarget,RunField,WriteResult,WorldView} from './types.js';

function useServices(){
  const r=useRuntime(),source=useOwner();
  return useMemo(()=>services(r,source),[r,source]);
}
export const useSRAgent=()=>useServices().agent;
export const useSRModels=()=>useServices().models;
export const useSRCapabilities=()=>useServices().capabilities;
export const useSRStateAPI=()=>useServices().state;
export const useSRAssets=()=>useServices().assets;
export function useSRPlugin(){
  const api=useServices();
  if(useOwner().ownerKind!=='plugin')throw Error('PLUGIN_REQUIRED');
  return api.plugin;
}
export function useSRSession(){
  const live=useLive(),s=useServices();
  return useMemo(()=>s.session(),[live,s]);
}
export function useSRWorld():WorldView;
export function useSRWorld(options:{optional:true}):WorldView|null;
export function useSRWorld(options?:{optional:true}){
  const ui=useLive().view?.ui[worldProviderId];
  const value=ui?.kind==='world'?ui.viewData:undefined;
  return useMemo(()=>{
    if(!value&&options?.optional)return null;
    if(!value||typeof value.id!=='string'||typeof value.name!=='string')throw Error('WORLD_UNAVAILABLE');
    return {id:value.id,name:value.name,...typeof value.cover==='string'&&{cover:value.cover},
      characters:(value.characters??[]) as unknown as WorldView['characters'],resources:(value.resources??[]) as unknown as WorldView['resources']};
  },[value,options?.optional]);
}
export const useSRLocale=()=>useRuntime().locale;
export function useSRAssetUrl(uri:string|null,source?:"world"){
  const {ownerId,ownerKind}=useOwner();
  const api=useRuntime().api,ui=useLive().view?.ui[worldProviderId];
  const world=ui?.kind==='world'?ui.viewData?.id:undefined;
  if(source==='world')return typeof world==='string'?assetUrl(api,'world',world,uri):null;
  return ownerId?assetUrl(api,ownerKind,ownerId,uri):null;
}
export function useSRUIState<T>(key:string,initial:T):readonly [T,(value:T|((prev:T)=>T))=>void]{
  const runtime=useRuntime(),{providerId:id,signal}=useOwner();
  const read=()=>runtime.getUI(id,key,initial) as T;
  const state=useSyncExternalStore(runtime.uiWatch,read);
  return [state,v=>!signal.aborted&&runtime.setUI(id,key,typeof v==='function'?(v as (prev:T)=>T)(read()):v)];
}
export function useSRCommand(command:SessionCommand){
  const runtime=useRuntime(),owner=useOwner(),s=useServices();
  const current=useRef(command);
  current.current=command;
  const signature=JSON.stringify(command);
  useLayoutEffect(()=>{
    if(!runtime.read().view)return;
    return runtime.register(owner,current.current,async(rawArgs,signal)=>{
      await current.current.execute({session:s.session(),agent:s.agent,models:s.models,capabilities:s.capabilities,rawArgs,signal});
    });
  },[signature,runtime,owner,s]);
}
type Result=Omit<RunField,'path'|'value'> & {value:Json|undefined};
const empty:Result={value:undefined,exists:false,runId:null,version:null};
export function useSRState<T extends StateTarget>(path:string,target:T):Result & {
  loading:boolean;error:Error|null;refresh():Promise<void>;set(value:Json):Promise<WriteResult<T>>;
};
export function useSRState(path:string,target:StateTarget){
  const {scope}=target;
  const requested=scope==='run'?target.runId:undefined;
  const invalidTarget=scope==='run'&&((target.threadId!==undefined&&target.threadId!=='main')||
    (requested!==undefined&&typeof requested!=='string'));
  const {state,events,sessionId}=useSRSession();
  const runtime=useRuntime(),owner=useOwner();
  const [row,show]=useState<Result>(empty),[loading,busy]=useState(true),[error,fail]=useState<Error|null>(null);
  const seenRow=useRef<Result>(empty);
  const pending=useRef<AbortController|null>(null);
  const versions=useRef(new Map<string,number>());
  const refresh=useCallback(async()=>{
    pending.current?.abort();
    const ctrl=pending.current=new AbortController();
    busy(true);fail(null);
    try{
      let next:Result;
      if(invalidTarget)throw Error('INVALID_REQUEST');
      if(scope==='run'){
        const t={scope,...requested!==undefined&&{runId:requested}} as const;
        const read=()=>readRunField(runtime,owner,state,sessionId,t,path,ctrl.signal);
        next=await read();
        while(!ctrl.signal.aborted&&next.runId&&next.version!==null){
          const wanted=versions.current.get(next.runId)??0;
          if(next.version>=wanted)break;
          versions.current.delete(next.runId);
          next=await read();
        }
      }else{
        const [field]=await state.query({scope},[path],{signal:ctrl.signal});
        next={...empty,value:field?.value,exists:field?.value!==undefined};
      }
      if(!ctrl.signal.aborted)show(seenRow.current=next);
    }catch(e){if(!ctrl.signal.aborted)fail(e as Error);}
    finally{if(!ctrl.signal.aborted){pending.current=null;versions.current.clear();busy(false);}}
  },[runtime,owner,state,sessionId,path,scope,requested,invalidTarget]);
  useLayoutEffect(()=>{
    show(seenRow.current=empty);
    const stop=()=>{pending.current?.abort();pending.current=null;versions.current.clear();};
    void refresh();
    if(invalidTarget)return stop;
    if(scope!=='run'){
      const related=(a:string,b:string)=>a===b||a.startsWith(b+'.')||a.startsWith(b+'[');
      const off=events.subscribe(['state.changed'],({data})=>{
        if(data.scope===scope&&(related(path,data.path)||related(data.path,path)))void refresh();
      });
      return ()=>{stop();off();};
    }
    const turns=events.subscribe(['run.created','run.deleted'],e=>{
      if(e.data.threadId!=='main'||e.data.sessionId!==sessionId)return;
      const id=e.event==='run.created'?e.data.runId:e.data.deletedRunId;
      if(requested!==undefined&&requested!==id)return;
      stop();
      if(requested!==undefined&&e.event==='run.deleted'){
        show(seenRow.current={...empty,value:null});fail(null);busy(false);
      }else void refresh();
    });
    const changed=events.subscribe({provider:worldProviderId,events:['state.changed']},({data})=>{
      const {runId,payload}=data,version=payload.version;
      if(data.sessionId!==sessionId||data.threadId!=='main'||!runId||payload.scope!=='run'||
        typeof version!=='number'||!Number.isSafeInteger(version)||version<=0||requested!==undefined&&requested!==runId)return;
      const seen=seenRow.current;
      if(runId===seen.runId&&version<=(seen.version??0))return;
      if(!pending.current&&runId!==seen.runId)return;
      versions.current.set(runId,Math.max(versions.current.get(runId)??0,version));
      if(!pending.current)void refresh();
    });
    return ()=>{stop();turns();changed();};
  },[events,path,scope,requested,sessionId,refresh,invalidTarget]);
  async function set(value:Json){
    if(scope!=='run')return (await state.update({scope},[{path,value}]))[0]!;
    const live=runtime.read();
    if(!row.exists||!row.runId||row.version===null||loading||error)throw Error('STATE_NOT_FOUND');
    if(live.status!=='idle')throw Error('THREAD_BUSY');
    if(live.view?.sessionId!==sessionId||live.latestRunId!==row.runId)throw Error('RUN_CONFLICT');
    return (await state.update({scope,runId:row.runId,expectedVersion:row.version},[{path,value}]))[0]!;
  }
  return {...row,loading,error,refresh,set};
}
