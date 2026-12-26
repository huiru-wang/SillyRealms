import type {drafts} from './run-data.js';
import {isDeepStrictEqual} from 'node:util';
import type {RunRecorder,ToolRecord,AssistantSnapshot,Outcome,Settlement,Committed,Assistant} from '../agent/history.js';
import {ensure,id,type Checkpoint,type RawEntry,type Row} from './types.js';
import {callsOf,closed,validate} from './history/boundary.js';
import type {Store} from './store/index.js';

function assistant(s:Store,runId:string,input:AssistantSnapshot) {
  const {messageId,message,status,calls}=input;
  const actual=message.content.filter(c=>c.type==='toolCall');
  ensure(message.content.length && (status!=='complete'?calls.length===0:
    actual.length===calls.length && new Set(calls.map(c=>c.id)).size===calls.length &&
    actual.every((c,i)=>id(c.id)===calls[i]?.id && c.name===id(calls[i]!.modelName) && id(calls[i]!.toolRef.name) && id(calls[i]!.toolRef.provider))));
  const entry:RawEntry={id:id(messageId),role:'assistant',type:'message',status,payload:{message},ext_data:{calls:calls.map(({id,toolRef})=>({id,toolRef}))},timestamp:message.timestamp};
  const tip=s.tip()!;
  const last=s.byId(tip.entryId);
  ensure(last.run_id===runId);
  if(last.status==='streaming') {
    ensure(last.id===messageId);
    return s.updateAssistant(last,entry);
  }
  if(last.type!=='compaction') closed(s,last);
  return s.append(runId,entry);
}

function modelCall(source:Row,order:number){
  const message:Assistant=JSON.parse(source.payload).message;
  return message.content.filter(c=>c.type==='toolCall')[order];
}
function toolResult(s:Store,runId:string,input:ToolRecord) {
  const {assistantEntryId,order,toolRef,status,message,references,display}=input;
  const source=s.byId(assistantEntryId);
  const call=callsOf(source)[order];
  const original=call&&modelCall(source,order);
  ensure(source.run_id===runId && source.status==='complete' && call && call.id===message.toolCallId &&
    call.toolRef.provider===toolRef.provider && call.toolRef.name===toolRef.name && original?.id===call.id && original.name===message.toolName &&
    message.isError===(status!=='success') && (status==='success'||!references?.length),'INVALID_PAIR');
  for(const ref of references??[]) {id(ref.source);id(ref.ref_id);}
  const payload={message,...(references?.length && {references})};
  const ext_data={tool:{assistantEntryId,order,toolRef,status,...(display && {display})}};
  const existing=s.byCall(runId,assistantEntryId,message.toolCallId);
  if(existing) {
    ensure(isDeepStrictEqual(JSON.parse(existing.payload),payload) &&
      isDeepStrictEqual(JSON.parse(existing.ext_data),ext_data),'RESULT_CONFLICT');
    return {entryId:existing.id,seq:existing.seq,inserted:false};
  }
  ensure(s.tip()?.seq===source.seq+order,'OUT_OF_ORDER');
  return {...s.append(runId,{type:'message',role:'toolResult',timestamp:message.timestamp,
    status:null,payload,ext_data}),inserted:true};
}

function closeTail(s:Store,runId:string,last:Row|undefined) {
  const committed:Committed[]=[];
  if(!last) return committed;
  if(last.status==='streaming') {
    s.updateAssistant(last,{type:'message',role:'assistant',timestamp:last.timestamp,status:'partial',
      payload:JSON.parse(last.payload),ext_data:JSON.parse(last.ext_data)});
    committed.push({entryId:last.id,role:'assistant',status:'partial'});
  } else {
    callsOf(last).forEach(({id,toolRef},order)=>{
      if(s.byCall(runId,last.id,id)) return;
      const {entryId}=toolResult(s,runId,{assistantEntryId:last.id,order,toolRef,status:'interrupted',
        message:{role:'toolResult',toolName:modelCall(last,order)!.name,toolCallId:id,timestamp:Date.now(),isError:true,
          content:[{type:'text',text:'No committed tool result.'}]}});
      committed.push({entryId,role:'toolResult',status:'interrupted'});
    });
  }
  return committed;
}

export function settle(s:Store,runId:string,outcome:Outcome):Settlement {
  const current=s.run(runId);
  ensure(current.status==='running'||current.status==='stopping','NOT_ACTIVE');
  const committed=closeTail(s,runId,s.lastAssistant(runId));
  const last=s.lastOf(runId);
  ensure(last.entryId===s.tip()?.entryId,'TIP_CHANGED');
  const reason=current.status==='stopping'?'cancelled':outcome.stopReason??(committed.length?'interrupted':null);
  const old:Checkpoint|null=current.context_checkpoint_json?JSON.parse(current.context_checkpoint_json):null;
  const overflow=outcome.diagnostics.find(d=>d.event==='overflow');
  const checkpoint=overflow?{throughEntryId:old?.throughEntryId??last.entryId,compactionId:old?.compactionId??null,
    diagnostics:{...old?.diagnostics,overflow:JSON.parse(JSON.stringify(overflow))}}:old;
  s.finish(runId,reason,outcome.usage,checkpoint);
  const state=reason===null?{status:'completed' as const,stopReason:null}:{status:'stopped' as const,stopReason:reason};
  return {...outcome,...state,runId,throughEntryId:last.entryId,throughSeq:last.seq,committed};
}

export function recorder(s:Store,runId:string,expected:string|null,check:()=>void,signal:AbortSignal,pending:ReturnType<typeof drafts>):RunRecorder {
  function write<T>(work:()=>T & (T extends PromiseLike<unknown>?never:T)):T {
    return s.transaction<T>(()=>{
      check();
      ensure(s.pending()?.id===runId,'NOT_ACTIVE');
      return work();
    });
  }
  return {
    accept(input){
      const receipt=s.transaction(()=>{
        check();
        signal.throwIfAborted();
        s.thread();
        ensure(input.executionId===runId && input.target.threadId===s.target.threadId && input.target.throughEntryId===expected
          && (s.tip()?.entryId??null)===expected && input.input.content.trim(),'ADMISSION_CONFLICT');
        s.insert(runId,id(input.agentId));
        pending.commit(s,input.contextProviders??[]);
        const contextIds=input.contexts.map(({role,payload,ext_data})=>{
          const {message}=payload;
          ensure(message.content.trim()&&message.role==='user'&&Object.keys(payload).length===1);
          return s.append(runId,{type:'context',role:id(role),payload:{message},status:null,ext_data,timestamp:message.timestamp}).entryId;
        });
        const userEntryId=s.append(runId,{type:'message',role:'user',status:'complete',
          payload:{message:input.input},timestamp:input.input.timestamp}).entryId;
        return {runId,contextIds,userEntryId,tipEntryId:userEntryId};
      });
      pending.accept();
      return receipt;
    },
    assistant:m=>write(()=>assistant(s,runId,m)),
    toolResult:r=>write(()=>toolResult(s,runId,r)),
    compaction:cut=>write(()=>{
      validate(s,cut,s.tip()!.seq);
      const result=s.append(runId,{type:'compaction',status:null,role:null,payload:cut,timestamp:Date.now()});
      s.progress(runId,cut.usage);
      return result;
    }),
    progress:(usage,checkpoint)=>write(()=>{
      if(checkpoint) {
        const row=s.byId(checkpoint.throughEntryId);
        ensure(row.run_id===runId && row.type!=='compaction');
        if(checkpoint.compactionId) ensure(s.byId(checkpoint.compactionId).type==='compaction');
      }
      s.progress(runId,usage,checkpoint);
    }),
    settle:outcome=>write(()=>settle(s,runId,outcome)),
  };
}

export function opening(content:string,timestamp:number):Assistant {
  ensure(content.trim());
  return {role:'assistant',timestamp,stopReason:'stop',content:[{type:'text',text:content}]};
}
