import {it,expect} from 'vitest';
import type {RunView} from '@sillyrealms/contracts/session-events';
import type {Method,Controls,Invoke} from '@sillyrealms/contracts/frame';
import {submission} from './submission.js';

const text='/行动\n  保留空格  ';
const turn:RunView={id:'r',threadId:'main',agentId:'n',createdAt:1,status:'stopped',stopReason:'cancelled',finishedAt:2,
  messages:[{id:'u',role:'user',status:'complete',content:text,timestamp:1}],tools:[],
  usage:{inputTokens:0,outputTokens:0,totalTokens:0,cacheReadTokens:0,cacheWriteTokens:0,complete:true}};
function stage(handle:(method:Method,options?:Controls<AbortSignal>)=>Promise<void>,draft=''){
  const calls:{method:Method;input:unknown}[]=[],errors:unknown[]=[];
  const invoke:Invoke<AbortSignal>=async<T>(scope:string,method:Method,input:unknown,options?:Controls<AbortSignal>)=>{
    expect(scope).toBe('platform');
    calls.push({method,input});
    await handle(method,options);
    return undefined as T;
  };
  const submit=submission({read:()=>({status:'idle',latestRunId:'r',view:null}),invoke,
    draft:()=>({text:draft,revision:1}),edit:next=>{draft=next;},report:e=>errors.push(e)},[],()=>{},()=>{});
  return {submit,calls,errors,draft:()=>draft,methods:()=>calls.map(c=>c.method)};
}
it('blocks duplicate regeneration and normal submission until completion and clears only its recovery at acceptance',async()=>{
  const {submit,calls,draft,methods,errors}=stage(async(method,options)=>{
    if(method==='agent.run'){
      expect(submit.read().waiting).toBe(true);
      options!.progress!('accepted',{});
      throw Error('after admission');
    }
  },'unsent');
  const task=submit.regenerate(turn);
  await submit.regenerate(turn);
  await submit.exclusive(async()=>{throw Error('concurrent');});
  await task;
  expect(methods()).toEqual(['recovery.save','runs.delete','agent.run','recovery.clear']);
  expect(errors).toEqual([Error('after admission')]);
  expect(calls[2]!.input).toEqual({threadId:'main',input:text});
  expect(calls[3]!.input).toEqual({id:(calls[0]!.input as {id:string}).id});
  expect(draft()).toBe('unsent');
  expect(submit.read()).toEqual({busy:false,waiting:false,recoveries:[]});
});
it('never deletes without a backup or sends after rejection of deletion',async()=>{
  for(const fail of ['recovery.save','runs.delete']){
    const s=stage(async m=>{if(m===fail)throw Error(fail);});
    await s.submit.regenerate(turn);
    expect(s.methods()).toEqual(fail==='recovery.save'?[fail]:['recovery.save',fail,'recovery.clear']);
    expect(s.errors).toHaveLength(1);
    expect(s.draft()).toBe('');
  }
});
it('escapes leading slashes after explicit rejection, but never fills on uncertain outcomes',async()=>{
  const failure=stage(async m=>{if(m==='agent.run')throw Error('THREAD_BUSY');});
  await failure.submit.regenerate(turn);
  expect(failure.draft()).toBe('/'+text);
  expect(failure.methods().at(-1)).toBe('recovery.clear');
  for(const fail of ['runs.delete','agent.run']){
    const s=stage(async m=>{if(m===fail)throw Object.assign(Error('lost'),{uncertain:true});});
    await s.submit.regenerate(turn);
    expect(s.methods().at(-1)).toBe(fail);
    expect(s.draft()).toBe('');
    expect(s.submit.read().recoveries).toMatchObject([{text,uncertain:true}]);
  }
});
