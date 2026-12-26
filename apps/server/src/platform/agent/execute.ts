import {observeWrites} from './observe.js';
import type {Observation} from '@sillyrealms/contracts/observation';
import {randomUUID} from 'node:crypto';
import {parseDefinition,type AgentDefinition} from './definition.js';
import {notifier,type ExecutionHooks,type Steps} from './hooks.js';
import type {BoundModel,DeltaObserver,Diagnostic,GenerationOptions,Reply} from './model.js';
import type {HistoryWindow,Receipt,RunRecorder,Settlement,HistoryReader,AssistantSnapshot,ToolRecord,Usage} from './history.js';
import {bind,type CapabilityProvider,type Scope} from './provider.js';
import {copyJson,safeCode} from './values.js';
import {prepare} from './context/prepare.js';
import {select} from './tools/select.js';
import {requester} from './inference/request.js';
import {budget,admit} from './inference/budget.js';
import {drive} from './inference/driver.js';

type Invocation={trace?:Observation;definition:AgentDefinition;model:BoundModel;input:string;providers?:readonly CapabilityProvider[];
  hooks?:ExecutionHooks;options?:GenerationOptions;signal?:AbortSignal};
export type Formal=Invocation & {executionId:string;history:HistoryWindow;record:RunRecorder;signal:AbortSignal};
export type Temporary=Invocation & {executionId?:string;history?:HistoryWindow;record?:never};
export type ProgressObserver={assistant?:(value:AssistantSnapshot)=>void;tool?:(value:ToolRecord)=>void;
  usage?:(value:Usage)=>void;summarizing?:()=>void;delta?:DeltaObserver;compact?:(event:Steps['PostCompact'])=>void};
export type RunObserver=ProgressObserver & {accepted:(receipt:Receipt)=>void};
function observe<T>(fn:((value:T)=>void)|undefined,value:T) {
  try {if(fn) void Promise.resolve(fn(structuredClone(value))).catch(()=>{});} catch { /* observer disconnected */ }
}
function readOnly(reader:HistoryReader):HistoryReader {
  const view:HistoryReader={
    recent:n=>copyJson(reader.recent(n)),run:id=>copyJson(reader.run(id)),page:q=>copyJson(reader.page(q)),
  };
  return Object.freeze(view);
}
async function perform(task:Formal|Temporary,observer:ProgressObserver & Partial<RunObserver>,record?:RunRecorder) {
  const {trace,history,input,signal=new AbortController().signal,executionId=randomUUID()}=task;
  signal.throwIfAborted();
  if(!input.trim()) throw Error('EMPTY_INPUT');
  const definition=parseDefinition(task.definition);
  const options=copyJson(task.options??{});
  const {id,contextWindow,maxTokens,reasoning}=task.model;
  const info=Object.freeze({id,contextWindow,maxTokens,reasoning});
  const model={...info,request:task.model.request.bind(task.model)};
  const scope:Scope=Object.freeze({executionId,input,mode:record?'run':'execute',model:info,signal,
    definition:Object.freeze({id:definition.id,name:definition.name,providers:definition.providers,tools:definition.tools}),
    ...(history && {target:copyJson(history.target),history:readOnly(history.reader)})});
  const diagnostics:Diagnostic[]=[{event:'execution',executionId}];
  const bound=bind(scope,task.providers??[],diagnostics);
  const effective=history?.effective()??{pages:[]};
  const hooks=notifier(task.hooks);
  const notify:typeof hooks=(name,input)=>{
    if(name==='PreCompact') observe(observer.summarizing,undefined);
    hooks(name,input);
  };
  const context=trace?.begin('context');
  context?.put('history',{target:history?.target,summary:effective.summary});
  const prepared=await prepare(definition,bound,context);
  admit(prepared,definition,info,options,bound.byId,diagnostics);
  context?.put('result',{...prepared,diagnostics});
  context?.end();
  signal.throwIfAborted();
  const receipt=record?.accept({executionId,agentId:definition.id,target:scope.target!,
    contextProviders:prepared.contextProviders,contexts:prepared.contributions.filter(c=>c.keep).map(c=>c.entry),input:prepared.input});
  if(receipt) {
    observe(observer.accepted,receipt);
    notify('MessageCommitted',{entryId:receipt.userEntryId,role:'user',status:'complete'});
  }
  let tip=receipt?.tipEntryId;
  let compactionId=effective.summary?.entryId??null;
  const requests=requester(model,options,signal,notify,diagnostics,(usage,adopt,requestUsage)=>{
    trace?.update({usage});
    observe(observer.usage,usage);
    record?.progress(usage,adopt&&tip?{compactionId,throughEntryId:tip,diagnostics:{modelId:id,latestContext:{
      inputTokens:requestUsage?.inputTokens??null,
      outputTokens:requestUsage?.outputTokens??null,
      cacheReadTokens:requestUsage?.cacheReadTokens??null,
      cacheWriteTokens:requestUsage?.cacheWriteTokens??null,
      totalTokens:requestUsage?.totalTokens??null,
      maxContextTokens:Math.min(contextWindow,definition.context.maxContextTokens),
      maxOutputTokens:Math.min(maxTokens,definition.context.maxOutputTokens,options.maxOutputTokens??maxTokens)}}}:undefined);
  },executionId,trace);
  let stopReason:string|null=null;
  try {
    signal.throwIfAborted();
    const selection=trace?.begin('tools');
    let tools:Awaited<ReturnType<typeof select>>;
    try{tools=await select(bound);}
    catch(error){selection?.fail(error,signal.aborted);throw error;}
    selection?.put('result',{tools:[...tools.values()].map(({ref,declaration})=>({ref,declaration})),diagnostics:diagnostics.filter(item=>item.event==='selection'||item.event==='provider')});
    selection?.end();
    const plan=budget({trace,definition,model,options,prepared,history:effective,receipt,tools:[...tools.values()].map(t=>t.declaration),
      notify,requests,diagnostics,commit:cut=>{
        const position=record?.compaction(cut);
        if(position) compactionId=position.entryId;
        return position?.entryId??null;
      },onCompact:e=>observe(observer.compact,e)});
    const reply=await drive({trace,scope,tools,requests,plan,record,notify,diagnostics,onDelta:observer.delta,onAssistant:v=>observe(observer.assistant,v),onTool:v=>observe(observer.tool,v),advance:id=>{tip=id;}});
    if(!record) return reply;
    if(reply.finishReason==='length') stopReason='length';
  } catch(error) {
    if(!record) throw error;
    stopReason=signal.aborted?'cancelled':safeCode(error,'EXECUTION_FAILED');
  }
  const outcome={usage:requests.usage,diagnostics};
  const settlement=record!.settle(stopReason?{...outcome,status:'stopped',stopReason}:{...outcome,status:'completed',stopReason:null});
  for(const message of settlement.committed) notify('MessageCommitted',message);
  return settlement;
}
export async function execute(task:Temporary,observer:ProgressObserver={}):Promise<Reply>{
  const result=await perform(task,observer);
  if(!('finishReason' in result)) throw Error('INVALID_EXECUTION');
  return result;
}
export async function run(task:Formal,observer:RunObserver):Promise<Settlement>{
  const result=await perform(task,observer,task.trace?observeWrites(task.record,task.trace):task.record);
  if(!('throughSeq' in result)) throw Error('INVALID_SETTLEMENT');
  return result;
}
