import type {AgentDefinition} from '../definition.js';
import type {Admission,AssistantSnapshot,Compaction,HistoryEntry,HistoryWindow,RunRecorder,ToolRecord} from '../history.js';
import type {Assistant,BoundModel,ModelRequest} from '../model.js';
import type {ToolCandidate} from '../provider.js';
import {emptyUsage} from '../inference/usage.js';

export const definition:AgentDefinition={id:'story',name:'A',instructions:[],context:{maxContextTokens:1000,maxOutputTokens:128},tools:[],providers:[]};
export const text=(text='OK'):Assistant=>({role:'assistant',timestamp:2,stopReason:'stop',content:[{type:'text',text}]});
export const call=(...names:string[]):Assistant=>({...text(),stopReason:'toolUse',
  content:names.map((name,i)=>({type:'toolCall',name,arguments:{},id:'call'+i}))});
export const tool=(name:string):ToolCandidate=>({name,description:name,parameters:{type:'object',properties:{}},execute:()=>({text:name})});
export function script(...answers:Assistant[]) {
  const requests:ModelRequest[]=[];
  const model:BoundModel={id:'mock',contextWindow:4096,maxTokens:256,reasoning:false,
    async request(request) {
      requests.push(request);
      const message=answers.shift();
      if(!message) throw Error('EXTRA_REQUEST');
      return {message,usage:{...emptyUsage(),inputTokens:2,outputTokens:1,totalTokens:3}};
    }};
  return {requests,model};
}
export function old(seq:number,n:number):HistoryEntry {
  return {entryId:'old'+seq,runId:'old',seq,type:'message',role:'user',status:'complete',ext_data:{},
    payload:{message:{role:'user',content:'x'.repeat(n),timestamp:0}}};
}
export function fixture(pages:HistoryEntry[][]=[]) {
  const log:string[]=[],admissions:Admission[]=[],cuts:Compaction[]=[],answers:AssistantSnapshot[]=[],results:ToolRecord[]=[];
  const controller=new AbortController();
  let seq=0;
  const position=()=>({entryId:'E'+(++seq),seq});
  const items=structuredClone(pages.flat());
  const target={threadId:'one',throughEntryId:items.at(-1)?.entryId??null};
  const history:HistoryWindow={target,reader:{
    page:()=>({items}),recent:()=>[],run:()=>({status:'completed',stopReason:null,messages:[]})},
    effective(){log.push('history');return {pages};},
  };
  const record:RunRecorder={
    accept(input) {
      log.push('accept');admissions.push(input);
      const contextIds=input.contexts.map(()=>position().entryId);
      const userEntryId=position().entryId;
      return {runId:input.executionId,contextIds,userEntryId,tipEntryId:userEntryId};
    },
    assistant(m) {log.push('assistant');answers.push(m);return position();},
    toolResult(r) {log.push('result');results.push(r);return {...position(),inserted:true};},
    compaction(c) {log.push('cut');cuts.push(c);return position();},
    progress(){log.push('progress');},
    settle(outcome) {log.push('settle');return {...outcome,runId:'R',throughEntryId:'E'+seq,throughSeq:seq,committed:[]};},
  };
  const task={history,executionId:'R',record,definition,signal:controller.signal,input:'<%- input %>'};
  return {task,controller,log,admissions,cuts,answers,results,observer:{accepted(){log.push('accepted');}}};
}
