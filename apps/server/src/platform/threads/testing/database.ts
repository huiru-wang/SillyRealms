import {onTestFinished} from 'vitest';
import {createScratch} from '../../../infra/files/scratch.js';
import {openDatabase} from '../../../infra/sqlite/connection.js';
import {createThreads,schema,type Threads,type WriteLease} from '../index.js';
import {zero} from '../types.js';
import type {AssistantSnapshot} from '../../agent/history.js';

export const t={sessionId:'one',threadId:'main'};
export const other={sessionId:'two',threadId:'main'};
export async function database() {
  const dir=await createScratch();
  let db=openDatabase(dir);
  onTestFinished(async()=>{db.close();await dir.dispose();});
  db.exec("CREATE TABLE sessions(id TEXT PRIMARY KEY); INSERT INTO sessions VALUES('one'),('two');"+schema);
  const threads=createThreads(db);
  threads.create(t);threads.create(other);
  return {db,threads,deleteParent(){db.prepare('DELETE FROM sessions WHERE id=?').run(t.sessionId);},reopen(){
    db.close();
    db=openDatabase(dir);
    return {threads:createThreads(db),db};
  }};
}
export function lease(threads:Threads,runId='r',target=t){
  return threads.acquire(target,runId,new AbortController().signal);
}
export const admission=(l:WriteLease)=>({executionId:l.runId,target:l.history.target,agentId:'agent',
  input:{role:'user' as const,content:'U',timestamp:1},
  contexts:[{role:'user',type:'context' as const,payload:{message:{role:'user' as const,content:'C',timestamp:0}},ext_data:{key:'X'}}]});
export function start(threads:Threads,id='r',target=t) {
  const l=lease(threads,id,target);
  const receipt=l.record.accept(admission(l));
  return {...l,receipt};
}
export const answer=(messageId:string,content='A'):AssistantSnapshot=>({
  messageId,status:'complete',calls:[],message:{role:'assistant',timestamp:3,content:[{type:'text',text:content}],stopReason:'stop'}});
export const outcome={status:'completed' as const,stopReason:null,diagnostics:[],usage:{...zero(),totalTokens:10}};
export function finish(l:WriteLease) {
  const result=l.record.settle(outcome);
  l.release();
  return result;
}
export function batch(l:WriteLease,name:string,complete=true) {
  const toolRef={provider:'p',name:'test'};
  const {entryId}=l.record.assistant({...answer(name),calls:[{id:'1',modelName:'test_p',toolRef}],message:{role:'assistant',stopReason:'toolUse',timestamp:1,
    content:[{type:'toolCall',id:'1',name:'test_p',arguments:{}}]}});
  const result={assistantEntryId:entryId,toolRef,order:0,status:'success' as const,
    references:[{source:'p',ref_id:name},{source:'p',ref_id:name}],message:{role:'toolResult' as const,timestamp:2,
      toolCallId:'1',toolName:'test_p',isError:false,content:[{type:'text' as const,text:'result'}]}};
  if(complete) l.record.toolResult(result);
  return result;
}
