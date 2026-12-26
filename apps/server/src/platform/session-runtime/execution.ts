import {randomUUID} from 'node:crypto';
import type {Execution,Mode,Observation,Parent,Span,Source,Totals} from '@sillyrealms/contracts/observation';
import type {HookInputs} from './extension.js';

const steps=['PreCompact','PostCompact','PreModelRequest','PostModelRequest','PreToolUse','PostToolUse'] as const;
const supported={
  run:['UserPromptSubmit','RunAccepted','MessageCommitted',...steps,'Interrupt','Stop','run.completed'],
  execute:steps,complete:[],
} satisfies Record<Mode,readonly (keyof HookInputs)[]>;
type Result={usage:Totals;status?:string;stopReason?:string|null;finishReason?:string};
export type Capture=(start:Partial<Parent>&{sessionId:string;mode:Mode;source:Source;executionId:string;supported:readonly string[]})=>Observation;

export function entry(capture?:Capture,parent?:Parent){
  return async function invoke<T extends Result>(mode:Mode,sessionId:string|undefined,resolveSource:(()=>Source)|undefined,
    input:unknown,signal:AbortSignal,work:(execution:Execution)=>Promise<T>){
    const executionId=randomUUID();
    if(!sessionId||!resolveSource||!capture)return work({executionId});
    let observer:Observation,initial:Span;
    try{
      const source=resolveSource();
      observer=capture({...parent,sessionId,executionId,mode,source,supported:supported[mode]});
      initial=observer.begin('initialize');
      initial.put('input',{source,mode,executionId,input});
    }catch{return work({executionId});}
    try{
      const result=await work({executionId,observer,initial});
      const reason=result.stopReason??result.finishReason;
      const status=result.status!=='stopped'?'completed':reason==='cancelled'?'cancelled':reason==='length'?'stopped':'failed';
      observer.update({usage:result.usage});
      if(mode!=='run'){
        const final=observer.begin('settle');
        final.put('result',result);
        final.end();
      }
      observer.finish(status,reason);
      return result;
    }catch(error){
      const cancelled=signal.aborted||error instanceof Error&&(['AbortError','TimeoutError'].includes(error.name)||error.message==='RUN_STOPPED');
      const reason=error instanceof Error&&/^[A-Z_0-9]+$/.test(error.message)?error.message:cancelled?'CANCELLED':'EXECUTION_FAILED';
      observer.finish(cancelled?'cancelled':'failed',reason,error);
      throw error;
    }
  };
}
