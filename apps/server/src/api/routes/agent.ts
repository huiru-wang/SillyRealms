import type {Context} from 'hono';
import type {Source} from '@sillyrealms/contracts/observation';
import type {Bindings} from '../binding.js';
import type {Hono} from 'hono';
import {randomUUID} from 'node:crypto';
import type {createSessionRuntime,RunRequest,TemporaryRequest,DirectRequest} from '../../platform/session-runtime/index.js';
import type {Threads} from '../../platform/threads/index.js';
import {requestFlow,type Track} from '../stream.js';
import type {Access} from '../access.js';
import type {Hub} from '../subscriptions.js';
import {id,json} from '../request.js';
import {ok} from '../response.js';
const base='/sessions/:id/threads/:threadId/runs';
type Server=Pick<ReturnType<typeof createSessionRuntime>,'sessionTasks'|'execute'|'complete'|'invoke'>;
export function agentRoutes(api:Hono,access:Access,server:Server,threads:Pick<Threads,'showRun'>,hub:Hub,track:Track,
  bindings:Bindings,plugin:(id:string)=>{name:string;version:string}){
  function caller(c:Context,sid?:string):(()=>Source)|undefined{
    if(!sid||c.req.header('X-SR-Trace')!=='1')return;
    return ()=>{
      if(!c.req.header('X-SR-Binding'))return {kind:'platform',id:'platform',name:'Platform'};
      try{
        const {ownerId,ownerKind,componentId}=bindings.read(c,sid);
        return {id:ownerKind+':'+ownerId,kind:ownerKind,componentId,...ownerKind==='plugin'?plugin(ownerId):{name:ownerId}};
      }catch{return {id:'unknown',kind:'unknown',name:'Unknown'};}
    };
  }
  api.post(base,async c=>{
    const sessionId=await access.check(c);
    const threadId=id(c,'threadId');
    const raw=await json<RunRequest>(c);
    const input={...raw,threadId};

    return requestFlow(track,c,async(signal,send,observe)=>{
      const done=await server.invoke('run',sessionId,caller(c,sessionId),input,signal,async execution=>{
        if(raw.threadId!==undefined&&raw.threadId!==threadId)throw Error('INVALID_THREAD');
        return server.sessionTasks(sessionId).run(input,{accepted({runId,userEntryId,tipEntryId}){
          observe(hub,sessionId,runId);
          send('accepted',{sessionId,threadId,runId,userEntryId,tipEntryId});
        }},signal,execution);
      });
      const {runId,status,stopReason,usage}=done;
      const view=threads.showRun({sessionId,threadId},runId);
      const text=view.messages.findLast(m=>m.role==='assistant')?.content??'';
      return {runId,threadId,text,usage,status,stopReason};
    });
  });
  api.post(base+'/:runId/stop',async c=>{
    await server.sessionTasks(await access.check(c)).stop(id(c,'threadId'),id(c,'runId'));
    return ok({});
  });
  for(const op of ['complete','execute'] as const)api.post('/agent/'+op,async c=>{
    const {sessionId,...input}=await json<(TemporaryRequest|DirectRequest)&{sessionId?:string}>(c);
    if(sessionId!==undefined&&(typeof sessionId!=='string'||!sessionId))throw Error('INVALID_SESSION');
    if(sessionId)await access.check(c,sessionId);
    return requestFlow(track,c,async(signal,send)=>{
      let seq=0,content='',reasoning='';
      const directId=randomUUID();
      const reply=await server.invoke(op,sessionId,caller(c,sessionId),input,signal,execution=>{
        const runtime=sessionId?server.sessionTasks(sessionId):server;
        return op==='complete'?runtime.complete(input as DirectRequest,d=>{
          const thinking=d.kind==='thinking';
          send('run.delta',{messageId:directId,offset:content.length,reasoningOffset:reasoning.length,status:'streaming',
            messages:[{role:'assistant',delta:thinking?{content:'',reasoning_content:d.content}:{content:d.content}}]});
          if(thinking)reasoning+=d.content;else content+=d.content;
        },signal,execution):runtime.execute(input as TemporaryRequest,{
          summarizing:()=>send('run.summarizing',{}),compact:()=>send('run.summarized',{entryId:null}),
          usage:usage=>send('run.usage',{usage}),
          assistant({messageId,message,status,calls}){
            const text=message.content.map(b=>b.type==='text'?b.text:'').join('');
            const thought=message.content.map(b=>b.type==='thinking'&&!b.redacted?b.thinking:'').join('');
            const delta={content:text.slice(content.length),reasoning_content:thought.slice(reasoning.length)};
            send('run.delta',{messageId,offset:content.length,reasoningOffset:reasoning.length,status,
              messages:[{role:'assistant',delta,...status!=='streaming'&&{snapshot:{content:text,reasoning_content:thought}}}]});
            content=status==='streaming'?text:'';
            reasoning=status==='streaming'?thought:'';
            if(status==='complete')seq++;
            calls.forEach((v,order)=>send('run.tool',{tool:{assistantEntryId:messageId,toolCallId:v.id,assistantSeq:seq,
              order,afterMessageId:messageId,label:v.toolRef.name,summary:'',status:'running'}}));
          },
          tool(v){send('run.tool',{tool:{assistantEntryId:v.assistantEntryId,toolCallId:v.message.toolCallId,assistantSeq:seq,
            order:v.order,afterMessageId:v.assistantEntryId,label:v.display?.label??v.toolRef.name,summary:v.display?.summary??'',
            status:v.status,resultEntryId:randomUUID()}});},
        },signal,execution);
      });
      const {text,finishReason,usage}=reply;
      return {text,finishReason,usage};
    });
  });
}
