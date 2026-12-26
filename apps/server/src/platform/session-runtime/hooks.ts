import type {Target} from '@sillyrealms/contracts/session';
import {scheduler} from '../skills/index.js';
import type {Observation,Participant} from '@sillyrealms/contracts/observation';
import type {HookInputs,LifecycleHooks,Source} from './extension.js';
import type {WriteLease} from '../threads/index.js';
import type {ExecutionHooks} from '../agent/hooks.js';
import {bindHookEvents,type PublishProvider} from './provider-events.js';

export function snapshot<T>(input:T):T {
  function deep(v:unknown) {
    if(v && typeof v==='object'&&!Object.isFrozen(v)) {
      Object.freeze(v);Object.values(v).forEach(deep);
    }
  }
  const result=structuredClone(input);deep(result);return result;
}
export function observeHook(trace:Observation|undefined,name:string,input:object){
  const hook=trace?.begin('hook',{name});
  hook?.put('input',input);
  let count=0,pending=0,failed=0,cancelled=false,dispatching=true;
  function finish(){
    if(dispatching||pending)return;
    hook?.end(count>0&&failed===count?'failed':failed||cancelled?'partialFailure':'completed',{count});
  }
  return {
    begin(participant:Participant){
      const child=trace?.begin('implementation',{name,index:++count,participant},hook);
      pending++;
      return {child,end(aborted:boolean,error?:{cause:unknown}){
        cancelled ||= aborted;
        if(error){
          if(!aborted)failed++;
          child?.fail(error.cause,aborted);
        }else child?.end(aborted?'cancelled':'completed');
        pending--;
        finish();
      }};
    },
    dispatched(){dispatching=false;finish();},
  };
}
export function registry(publish?:PublishProvider,drain?:(signal:AbortSignal)=>Promise<void>) {
  type Instance=Extension & {id:string;tools:ReadonlySet<string>;abort:AbortController;users:number;idle?:()=>void};
  const entries=new Map<string,Instance>();
  const live=new Set<Instance>();
  function release(instance:Instance){
    if(--instance.users===0)instance.idle?.();
  }
  async function retire(instance:Instance){
    if(instance.users)await new Promise<void>(resolve=>{instance.idle=resolve;});
    await drain?.(instance.abort.signal);
    instance.abort.abort();
    live.delete(instance);
  }
  type Extension={source?:Source;participant?:Participant;hooks?:LifecycleHooks};
  function prepareRegistration(id:string,extension:Extension,replacing:boolean){
    const tools=new Set(extension.source?.tools.map(t=>t.name));
    if(!id||id.trim()!==id||['platform','__proto__','constructor','prototype'].includes(id)||entries.has(id)!==replacing||
      extension.source && (extension.source.id!==id || tools.size!==extension.source.tools.length))
      throw Error('INVALID_EXTENSION');
    const instance:Instance={...extension,id,tools,abort:new AbortController(),users:0};
    return ()=>{
      const previous=entries.get(id);
      entries.set(id,instance);
      live.add(instance);
      if(previous)void retire(previous);
      return async()=>{
        if(entries.get(id)!==instance)return;
        entries.delete(id);
        await retire(instance);
      };
    };
  }
  // Retired registrations can still hold tasks after a disable or replacement.
  function inUse(id:string,hasBackground:(signal:AbortSignal)=>boolean){
    for(const instance of live){
      if(instance.id===id&&(instance.users>0||hasBackground(instance.abort.signal)))return true;
    }
    return false;
  }
  function acquire(ids:readonly string[],target?:Target) {
    const bound=new Map<string,Instance>();
    const subscribers=new Map<string,[string,Instance][]>();
    for(const id of new Set(ids)){
      const instance=entries.get(id);
      if(!instance)continue;
      try{if(target&&instance.source&&!instance.source.available(target))continue;}
      catch{console.error({code:'SOURCE_FAILED',phase:'available',id});continue;}
      instance.users++;
      bound.set(id,instance);
      for(const key of Object.keys(instance.hooks??{})){
        const list=subscribers.get(key)??[];
        list.push([id,instance]);
        subscribers.set(key,list);
      }
    }
    function dispatch<K extends keyof LifecycleHooks>(name:K,input:HookInputs[K],trace?:Observation,data?:WriteLease['hookData']) {
      const observation=observeHook(trace,name,input);
      for(const [id,instance] of subscribers.get(name)??[]) {
        const fn=instance.hooks?.[name];
        if(!fn||instance.abort.signal.aborted) continue;
        const {child,end}=observation.begin(instance.participant??{id,name:id});
        const lifetime=new AbortController();
        const signal=AbortSignal.any([instance.abort.signal,lifetime.signal]);
        const bound=bindHookEvents(id,input,signal,publish,child);
        instance.users++;
        const close=()=>{
          if(lifetime.signal.aborted)return;
          lifetime.abort();bound?.close();release(instance);
        };
        const fail=(error:unknown)=>{
          close();
          console.error({code:'HOOK_FAILED',id,name});
          end(instance.abort.signal.aborted,{cause:error});
        };
        try {
          const ns=instance.source?.runDataNamespace;
          const runData=ns&&data?.(ns,id,signal);
          const ctx=Object.freeze({signal,captureError:!!child,...bound?.session,...runData&&{runData}});
          const result=fn(snapshot(input),ctx);
          // A synchronous callback loses its capability before queued microtasks run.
          if(!result||typeof (result as PromiseLike<unknown>).then!=='function')close();
          void Promise.resolve(result).then(()=>{
            close();
            end(instance.abort.signal.aborted);
          },fail);
        }catch(error){fail(error);}
      }
      observation.dispatched();
    }
    return {bound,dispatch,release(){
      for(const instance of bound.values())release(instance);
      subscribers.clear();
      bound.clear();
    }};
  }
  const register=(id:string,extension:Extension)=>prepareRegistration(id,extension,false)();
  function close(){
    for(const instance of live)instance.abort.abort();
    entries.clear();
  }
  return {schedule:scheduler(),register,prepareRegistration,acquire,inUse,close,lookup:(id:string)=>entries.get(id),sources:()=>[...entries.values()].flatMap(e=>e.source??[])};
}
export type Registry=ReturnType<typeof registry>;
export type Identity={executionId:string;agentId:string;threadId:string;sessionId:string};
export type Acquired=ReturnType<Registry['acquire']>;
export function executionHooks(reg:Acquired,identity:Identity,mode:'run'|'execute',data:WriteLease['hookData'],trace?:Observation,beforeCompact?:()=>void):ExecutionHooks {
  const formal={...identity,mode:'run' as const,runId:identity.executionId};
  const step=()=>({...mode==='run'?formal:{...identity,mode:'execute' as const},timestamp:Date.now()});
  return {
    PreCompact:i=>{reg.dispatch('PreCompact',{...step(),...i},trace,data);beforeCompact?.();},
    PostCompact:i=>reg.dispatch('PostCompact',{...step(),...i},trace,data),
    PreModelRequest:i=>reg.dispatch('PreModelRequest',{...step(),...i},trace,data),
    PostModelRequest:i=>reg.dispatch('PostModelRequest',{...step(),...i},trace,data),
    PreToolUse:i=>reg.dispatch('PreToolUse',{...step(),...i},trace,data),
    PostToolUse:i=>reg.dispatch('PostToolUse',{...step(),...i},trace,data),
    MessageCommitted:i=>{if(mode==='run')reg.dispatch('MessageCommitted',{...formal,timestamp:Date.now(),...i},trace,data);},
  };
}
