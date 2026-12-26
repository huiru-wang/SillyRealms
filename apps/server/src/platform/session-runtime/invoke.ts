import type {Capture} from './execution.js';
import type {Execution} from '@sillyrealms/contracts/observation';
import {randomUUID} from 'node:crypto';
import {temporary,direct,type RunRequest,type TemporaryRequest,type DirectRequest} from '@sillyrealms/contracts/agent-ui';
export {formal,type RunRequest,type TemporaryRequest,type DirectRequest} from '@sillyrealms/contracts/agent-ui';
import type {Target} from '@sillyrealms/contracts/session';
import type {BoundModel,GenerationOptions,DeltaObserver} from '../agent/model.js';
import type {ProgressObserver} from '../agent/execute.js';
import type {Sessions} from '../sessions/index.js';
import type {Threads,WriteLease,RunDataReader} from '../threads/index.js';
import {execute,complete} from '../agent/index.js';
import {executionHooks,type Registry} from './hooks.js';
import type {PublishProvider} from './provider-events.js';
import {bind,selectExecution,type Resolved} from './bind.js';
import {mainThreadId} from './selection.js';

export interface Services {
  displayOrder?:(a:string,b:string)=>number;
  capture?:Capture;
  uiStatus?:(saved:Set<string>,registered:Set<string>)=>{removed:Set<string>;failed:string[]};
  sessions:Pick<Sessions,'get'|'updateUI'|'updatePreference'|'update'|'touch'|'transaction'>;
  threads:Pick<Threads,'acquire'|'markStopping'|'tip'|'active'|'history'|'create'|'remove'|'deleteTail'|'runData'>;
  resolve(id:string,report?:(changes:object[])=>void):Resolved;
  requireAvailable(id:string):void;
  requireText(id:string):{thinkingLevels:readonly string[]};
  defaultModel():string|null;
  bindText(id:string,signal:AbortSignal):Promise<BoundModel>;
  publish?(name:string,data:Readonly<Record<string,unknown>>):void;
  publishProvider?:PublishProvider;
}
type Options=Pick<RunRequest,'options'|'modelConfigId'>;
export function modelChoice(req:Options,target?:Target) {
  const config=target?.runtimeConfig;
  const id=req.modelConfigId??config?.apiModelConfigId;
  if(!id) throw Error('MODEL_REQUIRED');
  const level=req.options?.thinkingLevel??(config?.apiModelConfigId===id?config.thinkingLevel:null);
  const options:GenerationOptions={...(level && {thinkingLevel:level}),
    ...(req.options?.maxOutputTokens!==undefined&&{maxOutputTokens:req.options.maxOutputTokens}),
    ...(req.options?.temperature!==undefined&&{temperature:req.options.temperature})};
  return {id,options};
}
export const limits=(req:RunRequest)=>({...req.providers&&{providers:req.providers},...req.tools&&{tools:req.tools},...req.skills&&{skills:req.skills}});
export function taskSignal(signal:AbortSignal,timeout?:number) {
  return timeout?AbortSignal.any([signal,AbortSignal.timeout(timeout)]):signal;
}
// Temporary executions have a history boundary but never own a persistent run.
function temporaryData(threads:Services['threads'],target:{sessionId:string;threadId:string},entryId:string|null):WriteLease['hookData']{
  return (namespace,_,signal)=>{
    let prior:RunDataReader|undefined;
    const read=()=>{
      signal.throwIfAborted();
      return prior??=threads.history(target,{kind:'through',entryId},signal).runData(namespace);
    };
    const missing=():never=>{signal.throwIfAborted();throw Error('RUN_REQUIRED');};
    return {get:(key,id)=>id===undefined?missing():read().get(key,id),
      page:q=>read().page(q),set:missing,delete:missing};
  };
}
export function temporaryCalls(s:Services,reg:Registry,taskTarget?:()=>Target) {
  return {
    async execute(raw:TemporaryRequest,observer:ProgressObserver={},connection=new AbortController().signal,execution:Execution={executionId:randomUUID()}) {
      const target=taskTarget?.();
      const req=temporary.parse(raw);
      const signal=taskSignal(connection,req.timeoutMs);
      signal.throwIfAborted();
      if(!target && (req.threadId||req.skills?.length)) throw Error('SESSION_REQUIRED');
      const {executionId,observer:trace,initial}=execution;
      const threadId=target?req.threadId??mainThreadId:'';
      trace?.update({threadId,agentId:req.agentId});
      const choice=modelChoice(req,target);
      const definition=s.resolve(req.agentId,initial?changes=>initial.put('catalog',changes):undefined);
      trace?.update({agentName:definition.name,modelId:choice.id});
      const identity=target && {threadId,executionId,sessionId:target.sessionId,agentId:definition.id};
      const history=identity && s.threads.history(identity,{kind:'latest'},signal);
      const plan=selectExecution(reg,target,definition,limits(req),initial);
      try{
        const selected=await bind(plan,target,{threadId,executionId,mode:'execute',signal},history?.runData,initial);
        const model=await s.bindText(choice.id,signal);
        selected.check();
        initial?.put('selection',{choice,threadId,agentId:definition.id,providers:selected.definition.providers,model:model.id});
        initial?.end();
        return await execute({executionId,...trace&&{trace},model,definition:selected.definition,providers:selected.providers,options:choice.options,
          input:req.input,signal,...(identity && history && {history,hooks:executionHooks(plan,identity,'execute',temporaryData(s.threads,identity,history.target.throughEntryId),trace)})},observer);
      }finally{plan.release();}
    },
    async complete(raw:DirectRequest,onDelta?:DeltaObserver,connection=new AbortController().signal,execution:Execution={executionId:randomUUID()}){
      const target=taskTarget?.();
      const req=direct.parse(raw);
      const signal=taskSignal(connection,req.timeoutMs);
      const choice=modelChoice(req,target);
      execution.observer?.update({modelId:choice.id});
      const model=await s.bindText(choice.id,signal);
      execution.initial?.put('selection',{choice,model:model.id});
      execution.initial?.end();
      return complete({executionId:execution.executionId,...execution.observer&&{trace:execution.observer},model,messages:req.messages,signal,options:choice.options},onDelta);
    },
  };
}
