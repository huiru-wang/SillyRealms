import type {Observation} from '@sillyrealms/contracts/observation';
import type {Notify} from '../hooks.js';
import type {BoundModel,Diagnostic,GenerationOptions,ModelRequest,ModelResponse,Phase,Usage} from '../model.js';
import {cancellable,safeCode} from '../values.js';
import {emptyUsage,addUsage} from './usage.js';

type Input=Pick<ModelRequest,'messages'|'tools'|'onPartial'> & {phase:Phase;maxOutputTokens:number};
export function requester(model:BoundModel,options:GenerationOptions,signal:AbortSignal,
  notify:Notify,diagnostics:Diagnostic[],progress:(usage:Usage,adopt:boolean,requestUsage:Usage|undefined)=>void,executionId:string,trace?:Observation) {
  let index=0,usage=emptyUsage();
  async function send({maxOutputTokens,phase,messages,tools,onPartial}:Input) {
    signal.throwIfAborted();
    const step={phase,requestIndex:++index,modelId:model.id};
    const control=new AbortController();
    const local=AbortSignal.any([signal,control.signal]);
    let result:ModelResponse|undefined;
    let errorCode:string|undefined,writeFailure:unknown;
    notify('PreModelRequest',step);
    const node=trace?.begin('model',{model:model.id,phase,index});
    node?.put('input',{messages,tools,options:{...options,maxOutputTokens}});
    try {
      result=await cancellable(local,()=>model.request({executionId,...node&&{observation:node},messages:structuredClone(messages),tools:structuredClone(tools),
        phase,options:{...options,maxOutputTokens},maxRetries:0,signal:local,
        onPartial:snapshot=>{
          if(local.aborted) return;
          try { onPartial(structuredClone(snapshot)); }
          catch(error) { writeFailure=error; control.abort(); throw error; }
        }}));
      signal.throwIfAborted();
      if(['error','aborted'].includes(result.message.stopReason)) errorCode=result.errorCode??'MODEL_FAILED';
      return result;
    } catch(error) {
      node?.put('error',writeFailure??error);
      errorCode=signal.aborted?'RUN_STOPPED':safeCode(writeFailure??error,'MODEL_FAILED');
      throw writeFailure??error;
    } finally {
      control.abort();
      const status=signal.aborted?'cancelled' as const:errorCode?'failed' as const:'success' as const;
      const report={...step,status,...(result?.usage && {usage:result.usage}),...(errorCode && {errorCode})};
      node?.put('result',result);
      node?.end(status==='success'?'completed':status,{...result?.usage&&{usage:result.usage},...errorCode&&{error:errorCode}});
      notify('PostModelRequest',report);
      diagnostics.push({event:'request',...report});
      usage=addUsage(usage,result?.usage);
      const adopt=phase!=='compaction' && !!result && (!!result.usage || result.message.content.length>0);
      if(!writeFailure) progress(usage,adopt,result?.usage);
    }
  }
  return {send,get index(){return index;},get usage(){return usage;}};
}
export type Requester=ReturnType<typeof requester>;
