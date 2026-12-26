import type {Message,RunPage,RunDeletion,RunView,Delta,PlatformEvent} from '@sillyrealms/contracts/session-events';

// Keep provenance local to the renderer. Reloads, pagination and gap recovery
// supply plain messages, even when a restored run is still streaming.
const liveDeltas=new WeakMap<Message,number>();
export const liveTextStart=(message:Message)=>liveDeltas.get(message);

export function append(text:string,offset:number,delta:string){
  if(offset>text.length)return null;
  return text+delta.slice(text.length-offset);
}
export function merge(old:Message|undefined,d:Delta,timestamp:number):Message|null{
  if(old&&(old.role!=='assistant'||old.status!=='streaming'))return old;
  const {snapshot,delta}=d.messages[0];
  const text=snapshot?snapshot.content:append(old?.content??'',d.offset,delta.content);
  const thought=snapshot?snapshot.reasoning_content:append(old?.reasoning_content??'',d.reasoningOffset??0,delta.reasoning_content??'');
  if(text===null||thought===null)return null;
  const message:Message={id:d.messageId,timestamp:old?.timestamp??timestamp,role:'assistant',status:d.status,content:text,...thought&&{reasoning_content:thought}};
  if(!snapshot&&d.status==='streaming'){
    const start=old?liveTextStart(old)??old.content.length:0;
    if(text.length>start)liveDeltas.set(message,start);
  }
  return message;
}

export function removeRun(page:RunPage,d:RunDeletion):RunPage{
  if(d.threadId!=='main'||!page.items.some(r=>r.id===d.deletedRunId))return page;
  const head=page.items[0]?.id===d.deletedRunId;
  return {...page,items:page.items.filter(r=>r.id!==d.deletedRunId),
    tipEntryId:head?d.tipEntryId:page.tipEntryId,
    activeRunId:page.activeRunId===d.deletedRunId?null:page.activeRunId};
}

export function reduce(page:RunPage,e:PlatformEvent,agentId:string,refresh:(runId:string)=>void):RunPage{
  if(e.event==='run.deleted')return removeRun(page,e.data);
  if(!('runId' in e.data)||!('threadId' in e.data)||e.data.threadId!=='main')return page;
  const id=e.data.runId,run=page.items.find(r=>r.id===id);
  if(run?.finishedAt!=null)return page;
  if(e.event==='run.created'){
    if(run)return page;
    const created:RunView={id,threadId:'main',agentId,status:'running',stopReason:null,finishedAt:null,createdAt:e.data.timestamp,
      messages:e.data.messages,tools:[],usage:{inputTokens:0,outputTokens:0,totalTokens:0,cacheReadTokens:0,cacheWriteTokens:0,complete:false}};
    return {...page,items:[created,...page.items],activeRunId:id,tipEntryId:e.data.tipEntryId};
  }
  if(!run){refresh(id);return page;}
  const replace=(item:RunView)=>({...page,items:page.items.map(r=>r.id===id?item:r)});
  switch(e.event){
    case 'run.delta':{
      const old=run.messages.find(m=>m.id===e.data.messageId),message=merge(old,e.data,e.data.timestamp);
      if(!message){refresh(id);return page;}
      return replace({...run,messages:old?run.messages.map(m=>m===old?message:m):[...run.messages,message]});
    }
    case 'run.tool':{
      const tool=e.data.tool,old=run.tools.find(t=>t.assistantEntryId===tool.assistantEntryId&&t.toolCallId===tool.toolCallId);
      if(old&&old.status!=='running')return page;
      return replace({...run,tools:old?run.tools.map(t=>t===old?tool:t):[...run.tools,tool]});
    }
    case 'run.usage':return replace({...run,usage:e.data.usage});
    case 'run.completed':case 'run.stopped':{
      const item:RunView=e.event==='run.completed'?{...run,status:'completed',stopReason:null,finishedAt:e.data.timestamp}:
        {...run,status:'stopped',stopReason:e.data.stop_reason,finishedAt:e.data.timestamp};
      refresh(id);
      return {...replace(item),activeRunId:page.activeRunId===id?null:page.activeRunId,tipEntryId:e.data.tipEntryId};
    }
    case 'storage.error':refresh(id);
  }
  return page;
}
