import {setImmediate} from 'node:timers/promises';
import type {RunCompletedInput} from '@sillyrealms/contracts/hooks';
import type {Observation,Span} from '@sillyrealms/contracts/observation';
import type {RunDataWriter} from '../threads/index.js';
import {analysis,reason,type Narrative} from './analysis.js';
import type {CompletionSource} from './bind.js';
import type {Services} from './invoke.js';
import {observeHook} from './hooks.js';
import {bindHookEvents} from './provider-events.js';

type CompletionServices=Pick<Services,'capture'|'publishProvider'> & {
  threads:Pick<Services['threads'],'runData'>;
};
async function invoke(s:CompletionServices,source:CompletionSource,input:RunCompletedInput,through:string|null,
  parent:AbortSignal,narrative:Narrative|undefined,span?:Span){
  const lifetime=new AbortController();
  const signal=AbortSignal.any([parent,lifetime.signal]);
  signal.throwIfAborted();
  const {sessionId,threadId,runId}=input;
  const rows=s.threads.runData({sessionId,threadId},runId,source.namespace).withHistory(through,signal);
  const events=bindHookEvents(source.id,input,signal,s.publishProvider,span,rows.check)!;
  const {agent,stats,drain}=analysis(source,input,narrative,signal,rows.check,span,s.capture);
  const writes:{key:string;operation:string;result:string;version?:number}[]=[];
  function write<T extends {version:number}|boolean>(operation:string,key:string,work:()=>T){
    signal.throwIfAborted();
    try{
      const result=work();
      if(span)writes.push({operation,key,result:result===false?'absent':'committed',
        ...typeof result==='object'&&{version:result.version}});
      return result;
    }catch(error){
      if(span)writes.push({operation,key,result:reason(error)});
      throw error;
    }
  }
  const runData:RunDataWriter={
    get:rows.get,
    page:rows.page,
    set(key,value,version){return write('set',key,()=>rows.set(key,value,version));},
    delete(key,version){return write('delete',key,()=>rows.delete(key,version));},
  };
  let failure:string|undefined;
  const timeout=Error('HOOK_TIMEOUT');
  const timer=setTimeout(()=>lifetime.abort(timeout),60_000);
  try{
    rows.check();
    const result=source.handle(input,Object.freeze({...events.session,signal,runData,agent,...span&&{span}}));
    if(result&&typeof (result as PromiseLike<unknown>).then==='function')await result;
    signal.throwIfAborted();
  }catch(error){
    const cause=signal.reason===timeout?timeout:error;
    failure=reason(cause);
    throw cause;
  }finally{
    clearTimeout(timer);
    lifetime.abort();
    events.close();
    await drain();
    span?.put('processing',{sessionId,threadId,runId,revision:source.revision,...stats,writes,failure,cancelled:parent.aborted});
  }
}

export function completionTasks(s:CompletionServices){
  const shutdown=new AbortController();
  const pending=new Map<AbortSignal,Set<Promise<void>>>();
  // Each binding belongs to a single run and registration. No run IDs survive the binding.
  const dispatched=new WeakSet<CompletionSource>();
  function dispatch(sources:CompletionSource[],input:RunCompletedInput,through:string|null,narrative:Narrative|undefined,trace?:Observation){
    if(shutdown.signal.aborted)return;
    const eligible=sources.filter(source=>{
      if(source.signal.aborted)return false;
      if(dispatched.has(source)){
        console.error({code:'AGENT_CALL_LIMIT_EXCEEDED',runId:input.runId,id:source.id});
        return false;
      }
      dispatched.add(source);
      return true;
    });
    if(sources.length&&!eligible.length)return;
    const {sessionId,threadId,runId,agentId,timestamp}=input;
    const hook=observeHook(trace,'run.completed',{sessionId,threadId,runId,agentId,timestamp});
    Object.freeze(input);
    for(const source of eligible){
      const {child,end}=hook.begin(source.participant);
      const jobs=pending.get(source.signal)??new Set<Promise<void>>();
      if(jobs.size>=16){
        console.error({code:'HOOK_UNAVAILABLE',id:source.id});
        end(false,{cause:Error('HOOK_UNAVAILABLE')});
        continue;
      }
      pending.set(source.signal,jobs);
      const signal=AbortSignal.any([source.signal,shutdown.signal]);
      const task=setImmediate().then(()=>invoke(s,source,input,through,signal,narrative,child)).then(
        ()=>end(signal.aborted),
        error=>{
          if(!signal.aborted)console.error({code:reason(error)==='HOOK_TIMEOUT'?'HOOK_TIMEOUT':'HOOK_FAILED',id:source.id,name:'run.completed'});
          end(signal.aborted,{cause:error});
        }
      ).finally(()=>{
        jobs.delete(task);
        if(!jobs.size)pending.delete(source.signal);
      });
      jobs.add(task);
    }
    hook.dispatched();
  }
  async function drain(signal:AbortSignal){
    await Promise.allSettled(pending.get(signal)??[]);
  }
  return {dispatch,drain,hasPending:(signal:AbortSignal)=>pending.has(signal),async close(){
    shutdown.abort();
    await Promise.all([...pending.keys()].map(drain));
  }};
}
