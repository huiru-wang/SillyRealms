import type {Execution,Observation} from '@sillyrealms/contracts/observation';
import {randomUUID} from 'node:crypto';
import type {Target} from '@sillyrealms/contracts/session';
import type {WriteLease} from '../threads/index.js';
import type {RunObserver} from '../agent/execute.js';
import type {Settlement,RunRecorder,Assistant} from '../agent/history.js';
import {run} from '../agent/index.js';
import {bind,selectExecution,type CompletionSource} from './bind.js';
import {captureNarrative,type Narrative} from './analysis.js';
import type {completionTasks} from './run-completed.js';
import {executionHooks,type Registry,type Acquired,type Identity,snapshot} from './hooks.js';
import {formal,limits,modelChoice,taskSignal,type RunRequest,type Services} from './invoke.js';
import {mainThreadId} from './selection.js';

export function publish(s:Services,name:string,data:Record<string,unknown>) {
  try {s.publish?.(name,snapshot(data));} catch {console.error({code:'OBSERVER_FAILED',name});}
}

function content(m:Assistant){
  return {content:m.content.map(b=>b.type==='text'?b.text:'').join(''),
    reasoning_content:m.content.map(b=>b.type==='thinking'&&!b.redacted?b.thinking:'').join('')};
}

export function tasks(s:Services,reg:Registry,background:ReturnType<typeof completionTasks>) {
  const active=new Map<string,{plan:Acquired;identity:Identity;hookData:WriteLease['hookData'];trace:Observation|undefined;controller:AbortController}>();
  const pending=new Map<AbortController,Promise<Settlement>>();
  let closing=false;

  async function start(target:Target,input:RunRequest,observer:RunObserver,connection:AbortSignal,controller:AbortController,authorize:()=>void,execution:Execution) {
    const req=formal.parse(input);
    const {sessionId,runtimeConfig}=target;
    connection.throwIfAborted();
    authorize();
    const threadId=req.threadId??mainThreadId;
    const {executionId:runId,observer:trace,initial}=execution;
    trace?.update({threadId,agentId:req.agentId??runtimeConfig.agentId});
    const choice=modelChoice(req,target);
    trace?.update({modelId:choice.id});
    const definition=s.resolve(req.agentId??runtimeConfig.agentId,initial?changes=>initial.put('catalog',changes):undefined);
    trace?.update({agentName:definition.name});
    const identity={executionId:runId,agentId:definition.id,sessionId,threadId};
    const common={...identity,mode:'run' as const,runId};
    const thread={sessionId,threadId};
    const signal=taskSignal(controller.signal,req.timeoutMs);
    const plan=selectExecution(reg,target,definition,limits(req),initial);
    try {
      const lease=s.threads.acquire(thread,runId,signal);
      const {hookData}=lease;
      const disconnect=()=>controller.abort();
      connection.addEventListener('abort',disconnect,{once:true});
      const release=()=>{
        connection.removeEventListener('abort',disconnect);
        active.delete(runId);
        lease.release();
      };
      const saved=new Set<string>();
      let completed:CompletionSource[]=[];
      let narrative:Narrative|undefined;
      const through=lease.history.target.throughEntryId;
      let accepted=false;
      let settlement: Settlement;
      let modelId:string|null=null,provider:string|null=null;
      const event=(name:string,detail:Record<string,unknown>={})=>publish(s,name,{...thread,runId,provider,model:modelId,timestamp:Date.now(),...detail});
      let versions:Record<string,string|number>={};
      try {
        plan.dispatch('UserPromptSubmit',{...identity,mode:'run',timestamp:Date.now(),input:req.input},trace,hookData);
        const selected=await bind(plan,target,{threadId,executionId:runId,mode:'run',signal},lease.runData,initial);
        versions=selected.versions;
        const model=await s.bindText(choice.id,signal);
        modelId=model.id;provider=model.provider??null;
        const narrativeModel=selected.hasCandidates?
          captureNarrative(model,selected.definition,()=>completed.some(source=>!source.signal.aborted),value=>{narrative=value;}):model;
        const original=lease.record;
        const text=new Map<string,ReturnType<typeof content>>();
        let userTimestamp=0;
        const record:RunRecorder={
          ...original,
          accept(a) {
            authorize();selected.check();
            completed=selected.completed();
            userTimestamp=a.input.timestamp;
            return original.accept(a);
          },
          assistant(a) {
            const position=original.assistant(a);
            saved.add(position.entryId);
            const current=content(a.message);
            const prev=text.get(a.messageId);
            const offset=prev?.content.length??0,reasoningOffset=prev?.reasoning_content.length??0;
            text.set(a.messageId,current);
            const delta={content:current.content.slice(offset),reasoning_content:current.reasoning_content.slice(reasoningOffset)};
            event('run.delta',{messageId:a.messageId,offset,reasoningOffset,status:a.status,
              messages:[{role:'assistant',delta,...(a.status!=='streaming'&&{snapshot:current})}]});
            if(a.status==='complete') a.calls.forEach((call,order)=>event('run.tool',{tool:{assistantEntryId:a.messageId,
              toolCallId:call.id,assistantSeq:position.seq,afterMessageId:a.messageId,order,label:call.toolRef.name,summary:'',status:'running'}}));
            return position;
          },
          toolResult(r) {
            const position=original.toolResult(r);
            if(position.inserted) event('run.tool',{tool:{assistantEntryId:r.assistantEntryId,toolCallId:r.message.toolCallId,
              assistantSeq:position.seq-r.order-1,order:r.order,afterMessageId:r.assistantEntryId,label:r.display?.label??r.toolRef.name,
              summary:r.display?.summary??'',status:r.status,resultEntryId:position.entryId}});
            return position;
          },
          progress(usage,checkpoint) {original.progress(usage,checkpoint);event('run.usage',{usage});},
          settle:outcome=>s.sessions.transaction(()=>{
            const result=original.settle(outcome);
            s.sessions.touch(sessionId);
            return result;
          }),
        };
        const hooks=executionHooks(plan,identity,'run',hookData,trace,()=>event('run.summarizing'));
        initial?.put('selection',{choice,threadId,agentId:definition.id,providers:selected.definition.providers,model:model.id});
        initial?.end();
        settlement=await run({executionId:runId,...trace&&{trace},model:narrativeModel,signal,input:req.input,options:choice.options,history:lease.history,record,
          definition:selected.definition,providers:selected.providers,hooks},{
          accepted(receipt) {
            accepted=true;
            saved.add(receipt.userEntryId);
            active.set(runId,{plan,identity,controller,trace,hookData});
            connection.removeEventListener('abort',disconnect);
            plan.dispatch('RunAccepted',{...common,...receipt,timestamp:Date.now()},trace,hookData);
            event('run.created',{tipEntryId:receipt.tipEntryId,messages:[{id:receipt.userEntryId,role:'user',status:'complete',
              content:req.input,timestamp:userTimestamp}]});
            if(!connection.aborted) observer.accepted(receipt);
          },
          compact(value) {
            event('run.summarized',{entryId:value.entryId});
            if(!connection.aborted) observer.compact?.(value);
          },
          delta(value){if(!connection.aborted) observer.delta?.(value);},
        });
      } catch(error) {
        if(accepted) publish(s,'storage.error',{...thread,runId,errorCode:'SETTLEMENT_FAILED'});
        throw error;
      } finally {release();}
      const {usage,throughSeq,throughEntryId}=settlement;
      const state=settlement.status==='completed'?{status:'completed' as const,stopReason:null}:
        {status:'stopped' as const,stopReason:settlement.stopReason};
      plan.dispatch('Stop',{...common,timestamp:Date.now(),versions,usage,throughSeq,throughEntryId,...state},trace,hookData);
      const timestamp=Date.now();
      event('run.'+state.status,{timestamp,tipEntryId:throughEntryId,savedMessageIds:[...saved],...(state.stopReason && {stop_reason:state.stopReason})});
      if(state.status==='completed'&&(completed.length||trace)){
        background.dispatch(completed,{...common,timestamp,userText:req.input,assistantText:narrative?.assistantText??''},through,narrative,trace);
      }
      return settlement;
    } finally {plan.release();}
  }
  return {
    run(target:Target,input:RunRequest,observer:RunObserver,connection:AbortSignal,authorize:()=>void,execution:Execution={executionId:randomUUID()}) {
      if(closing) return Promise.reject(Error('SHUTDOWN'));
      const controller=new AbortController();
      const promise=start(target,input,observer,connection,controller,authorize,execution);
      pending.set(controller,promise);
      const cleanup=()=>pending.delete(controller);
      void promise.then(cleanup,cleanup);
      return promise;
    },
    async stop(sessionId:string,threadId:string,runId:string) {
      const item=active.get(runId);
      if(!item || item.identity.sessionId!==sessionId || item.identity.threadId!==threadId) throw Error('RUN_NOT_ACTIVE');
      if(!s.threads.markStopping(item.identity,runId)) return;
      item.plan.dispatch('Interrupt',{...item.identity,mode:'run',timestamp:Date.now(),runId},item.trace,item.hookData);
      item.controller.abort();
    },
    async close() {
      closing=true;
      for(const controller of pending.keys()) controller.abort();
      await Promise.allSettled(pending.values());
    },
  };
}
