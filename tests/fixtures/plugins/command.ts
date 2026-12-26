import {pack} from './index.js';

const command=`
import {useState} from 'react';
import {useSRCommand} from '@sillyrealms/sdk';
export default function CommandProbe(){
  const [result,set]=useState('');
  useSRCommand({id:'probe',title:'临时指令',async execute({agent,session,signal,rawArgs}){
    const reply=await agent.execute({agentId:session.effectiveAgentId,threadId:'main',input:'probe',tools:[]},{signal});
    if(rawArgs==='fail')throw Error('临时指令失败');
    set(reply.text);
  }});
  return result?<output>结果 {result}</output>:null;
}`;

const hook=`({hooks:{async 'run.completed'(input,ctx){
  const {text}=await ctx.agent.complete({instruction:'probe'});
  await ctx.runData.set({key:'reply',value:text,version:0});
  await ctx.events.emit({event:'reply.ready',data:{}});
}}})`;

const reader=`
import {useEffect} from 'react';
import {useSRSession} from '@sillyrealms/sdk';
export default function Reply(){
  const {events,latestRunId,status,runData,offerComposerPrediction}=useSRSession();
  useEffect(()=>{
    if(status!=='idle'||!latestRunId)return;
    let closed=false,withdraw;
    async function read(){
      const row=await runData.get({runId:latestRunId,key:'reply'});
      if(!closed&&row&&!withdraw)withdraw=offerComposerPrediction(row.value);
    }
    const off=events.subscribe({provider:'demo/probe',events:['reply.ready']},read);
    read();
    return ()=>{closed=true;off();withdraw?.();};
  },[events,latestRunId,status,runData,offerComposerPrediction]);
  return null;
}`;

export function commandPack({completed=false}={}){
  const components=[{id:'CommandProbe',path:'components/CommandProbe.tsx'}];
  const slots=[{id:'command',name:'临时指令',slot:'story.after',component:'CommandProbe'}];
  const files:Record<string,string>={'components/CommandProbe.tsx':command};
  if(completed){
    components.push({id:'Reply',path:'components/Reply.tsx'});
    slots.push({id:'reply',name:'完成通知',slot:'floating',component:'Reply'});
    files['components/Reply.tsx']=reader;
  }
  return pack({id:'demo/probe',name:'临时指令',specVersion:'0.1',version:'1.0.0',ui:{components,slots},
    ...completed&&{runtime:{entry:'quickjs',path:'runtime/main.js',hooks:['run.completed']}}},completed?hook:'',files);
}
