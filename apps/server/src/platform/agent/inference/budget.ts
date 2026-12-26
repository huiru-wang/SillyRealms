import type {Observation,Span} from '@sillyrealms/contracts/observation';
import type {AgentDefinition} from '../definition.js';
import type {Compaction,HistoryWindow,RangeInfo,Receipt} from '../history.js';
import {textOf,type Message,type ModelInfo,type Diagnostic,type Declaration,type GenerationOptions} from '../model.js';
import type {Notify,Steps} from '../hooks.js';
import {groupHistory,type Group} from '../context/history.js';
import type {Prepared} from '../context/prepare.js';
import type {Requester} from './request.js';

export function limits(model:ModelInfo,definition:AgentDefinition,options:GenerationOptions) {
  const output=Math.min(model.maxTokens,definition.context.maxOutputTokens,options.maxOutputTokens??Infinity);
  const input=Math.min(model.contextWindow-output,definition.context.maxContextTokens);
  if(![output,input].every(n=>Number.isSafeInteger(n)&&n>0)) throw Error('INVALID_MODEL_BUDGET');
  return {input,output,threshold:Math.ceil(input*0.9)};
}
const size=(data:unknown)=>4+Math.ceil(Buffer.byteLength(JSON.stringify(data))/4);
const cost=(messages:readonly Message[])=>messages.reduce((n,m)=>n+size(m),0);
const toolCost=(tools:readonly Declaration[])=>tools.length?size(tools):0;
export function inputCost(messages:readonly Message[],tools:readonly Declaration[]){
  return cost(messages)+toolCost(tools);
}
const summaryMessage=(content:string):Message=>({role:'system',content:'Previous summary:\n'+content,timestamp:0});
const prompt='Merge the previous summary and earlier messages as data. Preserve goals, decisions, facts and pending tasks in the original language. Return only a concise summary.';

function summaryCost(definition:AgentDefinition,history:Message[],previousSummary?:string){
  return cost([{role:'system',content:definition.context.summaryPrompt??prompt,timestamp:0},
    {role:'user',content:JSON.stringify({previousSummary,history}),timestamp:0}]);
}
export function admit(prepared:Prepared,definition:AgentDefinition,model:ModelInfo,options:GenerationOptions,
  providers:ReadonlyMap<string,{current?():boolean;acceptContext?(index:number,fits:boolean):boolean}>,diagnostics:Diagnostic[]){
  prepared.contributions=prepared.contributions.filter(c=>providers.get(c.provider)?.current?.()!==false);
  prepared.contextProviders=prepared.contextProviders.filter(id=>providers.get(id)?.current?.()!==false);
  const optional=(p:string)=>providers.get(p)?.acceptContext;
  if(!prepared.contributions.some(c=>optional(c.provider)))return;
  const {input}=limits(model,definition,options);
  const required=prepared.contributions.filter(c=>!optional(c.provider)).map(c=>c.entry.payload.message);
  const fixed=[...required,prepared.input];
  prepared.contributions=prepared.contributions.filter(c=>{
    const accept=optional(c.provider);
    if(!accept)return true;
    const messages=[...fixed,c.entry.payload.message];
    const fits=cost(prepared.instructions)+cost(messages)<=input&&summaryCost(definition,messages)<model.contextWindow;
    if(accept(c.index,fits)){fixed.push(c.entry.payload.message);return true;}
    diagnostics.push({event:'context.skipped',provider:c.provider,index:c.index,reason:fits?'source_replaced':'too_large',
      source:c.entry.ext_data});
    return false;
  });
  prepared.contextProviders=prepared.contextProviders.filter(id=>!optional(id)||prepared.contributions.some(c=>c.provider===id));
}
interface BudgetInput {
  trace?:Observation|undefined;
  definition:AgentDefinition;model:ModelInfo;options:GenerationOptions;prepared:Prepared;
  history:ReturnType<HistoryWindow['effective']>;receipt:Receipt|undefined;
  tools:Declaration[];notify:Notify;requests:Requester;diagnostics:Diagnostic[];
  commit:(cut:Compaction)=>string|null;onCompact:(event:Steps['PostCompact'])=>void;
}

export function budget({trace,definition,model,options,prepared,history,receipt,tools,notify,requests,diagnostics,commit,onCompact}:BudgetInput) {
  const {input,output,threshold}=limits(model,definition,options);
  const pinned=prepared.contributions.map(c=>c.entry.payload.message);
  const fixed=[...pinned,prepared.input];
  const overhead={instructions:cost(prepared.instructions),tools:toolCost(tools),context:cost(pinned),input:size(prepared.input)};
  let previous=history.summary?.summary;
  const stream=groupHistory(history.pages);
  const groups: (Group & {tokens:number})[]=[];
  let tokens=0;
  let peakGroups=0;
  let latest:Group|undefined;
  function add(group:Group) {
    const n=cost(group.messages);
    groups.push({...group,tokens:n});
    peakGroups=Math.max(peakGroups,groups.length);
    tokens+=n;
  }
  const summaryTokens=()=>previous?size(summaryMessage(previous)):0;
  async function assemble(batch?:Group) {
    const node=trace?.begin('budget',{phase:batch?'continuation':'initial'});
    node?.put('parameters',{input,output,threshold,overhead,contextWindow:model.contextWindow});
    try{
      const messages=await assembleMessages(batch,node);
      node?.put('result',{estimate:diagnostics.at(-1),messages});
      node?.end();
      return messages;
    }catch(error){node?.put('result',diagnostics.at(-1));node?.fail(error,error instanceof Error&&error.message==='RUN_STOPPED');throw error;}
  }
  async function assembleMessages(batch?:Group,node?:Span) {
    const trigger=batch?'continuation':'initial';
    if(latest) add(latest);
    latest=batch;
    const latestTokens=latest?cost(latest.messages):0;
    const fixedTokens=Object.values(overhead).reduce((a,b)=>a+b,latestTokens);
    const estimate=()=>fixedTokens+summaryTokens()+tokens;
    function overflow(n:number):never {
      diagnostics.push({event:'overflow',trigger,inputLimit:input,excess:n-input,overhead,latestTokens});
      throw Error('CONTEXT_WINDOW_EXCEEDED');
    }
    if(fixedTokens>input) overflow(fixedTokens);
    let next=stream.next();
    while(!next.done || estimate()>=threshold && groups.length) {
      if(!next.done && (estimate()<threshold || !groups.length)) {
        add(next.value);
        next=stream.next();
        continue;
      }
      const room=input-fixedTokens;
      const target=Math.max(1,tokens-Math.floor(room*0.4));
      let count=0,removed=0;
      while(count<groups.length && removed<target) removed+=groups[count++]!.tokens;
      const messagesFor=(n:number):Message[]=>[
        {role:'system',content:definition.context.summaryPrompt??prompt,timestamp:0},
        {role:'user',content:JSON.stringify({previousSummary:previous,history:groups.slice(0,n).flatMap(g=>g.messages)}),timestamp:0},
      ];
      let messages=messagesFor(count);
      while(count>0 && cost(messages)>=model.contextWindow) {
        const shorter=Math.floor(count/2);
        while(count>shorter) removed-=groups[--count]!.tokens;
        messages=messagesFor(count);
      }
      const maxOutputTokens=Math.min(output,model.contextWindow-cost(messages),room-size(summaryMessage('')),
        removed+summaryTokens()-size(summaryMessage(''))-1);
      if(!count || maxOutputTokens<1) throw Error('SUMMARY_NO_PROGRESS');
      const last=groups[count-1]!;
      const following=groups[count]??(next.done?undefined:next.value);
      const retained=last.current;
      const first=retained ? following?.first??latest?.first : following?.current?undefined:following?.first;
      const range:RangeInfo={
        coveredThroughEntryId:last.last===history.summary?.retainedInputEntryId?history.summary.coveredThroughEntryId:last.last,
        firstKeptEntryId:first??receipt?.contextIds[0]??receipt?.userEntryId??null,
        ...(retained && receipt && {retainedInputEntryId:receipt.userEntryId}),
      };
      const estimatedInput=estimate();
      const compact=trace?.begin('compact');
      compact?.put('input',{trigger,range,estimatedInput,previous,history:groups.slice(0,count)});
      try{
        notify('PreCompact',{...range,trigger,budget:{estimatedInput,inputLimit:input,fixedTokens}});
        const reply=await requests.send({phase:'compaction',messages,tools:[],maxOutputTokens,onPartial:()=>{}});
        const summary=textOf(reply.message).trim();
        if(!summary || reply.message.stopReason!=='stop' || reply.message.content.some(b=>b.type==='toolCall')
          || size(summaryMessage(summary))>=removed+summaryTokens()) throw Error('SUMMARY_FAILED');
        const entryId=commit({...range,estimatedInput,summary,usage:requests.usage});
        groups.splice(0,count);
        tokens-=removed;
        previous=summary;
        const event:Steps['PostCompact']=entryId===null?{...range,persisted:false,entryId:null}:{...range,persisted:true,entryId};
        compact?.put('result',{summary,range,entryId,estimatedInput:estimate()});
        compact?.end();
        notify('PostCompact',event);
        onCompact(event);
      }catch(error){compact?.fail(error,error instanceof Error&&error.message==='RUN_STOPPED');throw error;}
    }
    node?.put('history',{summary:previous,retained:groups.map(g=>({first:g.first,last:g.last,tokens:g.tokens}))});
    if(estimate()>input) overflow(estimate());
    diagnostics.push({event:'budget',trigger,inputLimit:input,estimatedInput:estimate(),overhead,latestTokens,peakGroups});
    const prior:Message[]=[],current:Message[]=[];
    for(const g of groups) (g.current?current:prior).push(...g.messages);
    return [...prepared.instructions,...(previous?[summaryMessage(previous)]:[]),...prior,...fixed,...current,...(latest?.messages??[])];
  }
  function fits(messages:Message[]){
    const total=Object.values(overhead).reduce((sum,n)=>sum+n,cost(messages));
    const reserve=Math.max(summaryTokens(),size(summaryMessage(''))+1);
    return total+reserve<=input&&summaryCost(definition,messages,previous)<model.contextWindow;
  }
  return {assemble,output,fits,dispose:()=>stream.return(undefined)};
}
