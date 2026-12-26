import {randomUUID} from 'node:crypto';
import type {Observation} from '@sillyrealms/contracts/observation';
import { textOf,type BoundModel,type GenerationOptions,type DeltaObserver,type Message,type ModelRequest,type Reply } from './model.js';
import { cancellable,copyJson } from './values.js';
import { addUsage,deltas,emptyUsage } from './inference/usage.js';

export type DirectRequest={executionId?:string;trace?:Observation;model:BoundModel;messages:readonly {role:'system'|'assistant'|'user';content:string}[];options?:GenerationOptions;signal?:AbortSignal};
export async function complete({executionId=randomUUID(),trace,model,messages,options,signal=new AbortController().signal}:DirectRequest,onDelta?:DeltaObserver):Promise<Reply>{
  if(!messages.length) throw Error('INVALID_MESSAGES');
  const prepared=messages.map(({role,content}):Message=>{
    if(!['assistant','user','system'].includes(role)||typeof content!=='string') throw Error('INVALID_MESSAGES');
    const timestamp=Date.now();
    return role==='assistant'?{role,content:[{type:'text',text:content}],timestamp,stopReason:'stop'}:{role,content,timestamp};
  });
  return completeMessages({executionId,model,signal,messages:prepared,tools:[],options:options??{},...trace&&{trace}},onDelta);
}

type Structured=Pick<ModelRequest,'signal'|'messages'|'tools'|'serialization'> & {
  model:BoundModel;executionId:string;trace?:Observation;options:GenerationOptions;
};
export async function completeMessages({executionId,model,trace,signal,messages,tools,options,serialization}:Structured,onDelta?:DeltaObserver):Promise<Reply>{
  const maxOutputTokens=Math.min(options.maxOutputTokens??Infinity,model.maxTokens);
  if(!Number.isSafeInteger(maxOutputTokens)||maxOutputTokens<=0) throw Error('INVALID_MODEL_BUDGET');
  const emit=deltas(onDelta);
  let active=true;
  const node=trace?.begin('model',{index:1,phase:'direct',model:model.id});
  node?.put('input',{messages,tools,options:{...options,maxOutputTokens}});
  try {
    const result=await cancellable(signal,()=>model.request({executionId,...node&&{observation:node},messages,options:copyJson({...options,maxOutputTokens}),
      signal,phase:'direct',tools,...serialization&&{serialization},maxRetries:0,onPartial:m=>{if(active&&!signal.aborted)emit(m);}}));
    const {message,usage}=result;
    node?.put('result',result);
    if(usage)trace?.update({usage});
    const finishReason=message.stopReason;
    if(message.content.some(b=>b.type==='toolCall') || (finishReason!=='length' && finishReason!=='stop'))
      throw Error(result.errorCode??'MODEL_OUTPUT_INVALID');
    if(serialization==='narrative'){
      if(finishReason==='length')throw Error('MODEL_OUTPUT_TRUNCATED');
      if(!textOf(message).trim())throw Error('MODEL_OUTPUT_INVALID');
    }
    node?.end('completed',usage?{usage}:{});
    emit(message);
    return {text:textOf(message),finishReason,usage:addUsage(emptyUsage(),usage),diagnostics:[]};
  }catch(error){node?.fail(error,signal.aborted);throw error;} finally {active=false;}
}
