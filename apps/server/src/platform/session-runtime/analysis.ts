import {z} from 'zod';
import {snapshot} from './hooks.js';
import type {RunCompletedContext,RunCompletedInput} from '@sillyrealms/contracts/hooks';
import type {Span} from '@sillyrealms/contracts/observation';
import type {AgentDefinition} from '../agent/definition.js';
import type {BoundModel,ModelRequest} from '../agent/model.js';
import {modelLimits,inputCost,completeMessages} from '../agent/index.js';
import type {CompletionSource} from './bind.js';
import {entry,type Capture} from './execution.js';

export type Narrative=Pick<ModelRequest,'messages'|'tools'|'options'> & {
  model:BoundModel;limit:number;assistantText:string;
};

// The requester gives the model a structured copy. Retain no signal, observer or history.
export function captureNarrative(model:BoundModel,definition:AgentDefinition,needed:()=>boolean,save:(value:Narrative)=>void):BoundModel{
  return {...model,async request(request){
    const result=await model.request(request);
    const {messages,tools,phase,options}=request;
    if(needed()&&(phase==='initial'||phase==='continuation')&&result.message.stopReason==='stop'){
      const assistant=result.message;
      save({model,...snapshot({messages:[...messages,assistant],tools,options}),limit:modelLimits(model,definition,options).input,
        assistantText:assistant.content.map(b=>b.type==='text'?b.text:'').join('')});
    }
    return result;
  }};
}

const query=z.strictObject({instruction:z.string().refine(value=>!!value.trim())});
export function reason(error:unknown){
  return error instanceof Error&&/^[A-Z_0-9]+$/.test(error.message)?error.message:'FAILED';
}
export function analysis(source:CompletionSource,input:RunCompletedInput,narrative:Narrative|undefined,
  signal:AbortSignal,check:()=>void,span:Span|undefined,capture:Capture|undefined){
  const stats={calls:0,attempts:[] as string[]};
  let claimed=false;
  let inflight:Promise<unknown>|undefined;
  const agent:RunCompletedContext['agent']={
    async complete(raw){
      try{
        signal.throwIfAborted();
        const parsed=query.safeParse(raw);
        if(!parsed.success)throw Error('INVALID_INSTRUCTION');
        if(claimed)throw Error('AGENT_CALL_LIMIT_EXCEEDED');
        claimed=true;
        check();
        if(!narrative)throw Error('MODEL_UNAVAILABLE');
        const {messages,model,tools,options,limit}=narrative;
        const {instruction}=parsed.data;
        const kind=source.kind;
        const invoke=entry(span?capture:undefined,span?{parentRunId:input.runId,parentNodeId:span.nodeId}:undefined);
        const task=invoke('complete',input.sessionId,()=>({...source.participant,kind,id:kind+':'+source.id}),
          {instruction},signal,async({executionId,observer,initial})=>{
            if(observer)span?.link?.(executionId);
            observer?.update({threadId:input.threadId,agentId:input.agentId,modelId:model.id});
            const prompt=[...messages,{role:'user' as const,content:instruction,timestamp:Date.now()}];
            const estimate=inputCost(prompt,tools);
            initial?.put('parameters',{estimate,limit,modelId:model.id});
            if(estimate>limit)throw Error('CONTEXT_WINDOW_EXCEEDED');
            initial?.end();
            stats.calls++;
            const result=await completeMessages({executionId,model,messages:prompt,serialization:'narrative',tools,options,signal,...observer&&{trace:observer}});
            if(result.finishReason!=='stop')throw Error('MODEL_OUTPUT_INVALID');
            return {text:result.text,usage:result.usage,finishReason:'stop' as const};
          });
        inflight=task;
        const reply=await task;
        signal.throwIfAborted();
        check();
        if(span)stats.attempts.push('completed');
        return reply;
      }catch(error){
        if(span)stats.attempts.push(signal.aborted?'CANCELLED':reason(error));
        throw error;
      }
    }
  };
  return {agent:Object.freeze(agent),stats,async drain(){
    narrative=undefined;
    if(inflight)await Promise.allSettled([inflight]);
    inflight=undefined;
  }};
}
