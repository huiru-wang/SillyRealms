import type {FullEntry,HistoryEntry,Visible,Assistant} from '../../agent/history.js';
import type {Row,RunRow,Usage,Checkpoint} from '../types.js';

export function project(row:Row,publicOnly:boolean,effective:boolean):FullEntry|null {
  const base={entryId:row.id,runId:row.run_id,seq:row.seq};
  const payload=JSON.parse(row.payload);
  if(row.type==='compaction') return {...base,type:'compaction',role:null,payload};
  let ext_data=JSON.parse(row.ext_data);
  if(row.type==='context') return {...base,type:'context',role:row.role!,payload,ext_data};
  if(row.role==='assistant') {
    const message:Assistant=payload.message;
    if(effective && row.status!=='complete') {
      message.content=message.content.filter(b=>b.type!=='toolCall');
      if(!message.content.length) return null;
    }
    if(publicOnly) {
      payload.message={role:'assistant',timestamp:message.timestamp,content:message.content.flatMap(b=>
        b.type==='text'?[{type:'text',text:b.text}]:[])};
      ext_data={};
    }
  }
  if(publicOnly && row.role==='toolResult') {
    const {toolCallId,toolName,isError,timestamp,content}=payload.message;
    payload.message={role:'toolResult',toolCallId,toolName,isError,timestamp,content};
    const {status,display}=ext_data.tool;
    ext_data={tool:{status,...(display && {display})}};
  }
  return {...base,type:'message',role:row.role,payload,status:row.status,ext_data} as HistoryEntry;
}
export function visible(rows:Row[]):Visible[] {
  const list:Visible[]=[];
  for(const row of rows) {
    if(row.type!=='message'||(row.role!=='user'&&row.role!=='assistant')) continue;
    const {message}=JSON.parse(row.payload);
    const content=typeof message.content==='string'?message.content:(message as Assistant).content.map(b=>b.type==='text'?b.text:'').join('');
    if(content) list.push({entryId:row.id,runId:row.run_id,role:row.role,content,timestamp:row.timestamp});
  }
  return list;
}
export function runView(row:RunRow,rows:Row[]) {
  const tools=rows.filter(r=>r.role==='toolResult').map(r=>{
    const {status,display,toolRef,assistantEntryId,order}=JSON.parse(r.ext_data).tool;
    return {entryId:r.id,assistantEntryId,order,status,toolRef,...(display&&{display})};
  });
  return {runId:row.id,agentId:row.agent_id,status:row.status,stopReason:row.stop_reason,createdAt:row.created_at,finishedAt:row.finished_at,
    origin:rows.some(r=>r.role==='user')?'agent':'opening',usage:JSON.parse(row.usage) as Usage,
    checkpoint:row.context_checkpoint_json?JSON.parse(row.context_checkpoint_json) as Checkpoint:null,
    messages:visible(rows),tools};
}
