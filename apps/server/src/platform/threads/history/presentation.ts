import type {RunView,Message,ToolView,BudgetFailure} from '@sillyrealms/contracts/session-events';
import type {Assistant} from '../../agent/history.js';
import type {Row,RunRow} from '../types.js';

export function failure(checkpoint:string|null):BudgetFailure|undefined {
  const entry=checkpoint&&JSON.parse(checkpoint)?.diagnostics?.overflow;
  if(!entry) return;
  const {trigger,inputLimit,excess,overhead,latestTokens}=entry;
  const nodes=Object.entries({...overhead,latest:latestTokens}).map(([name,n])=>({name,tokens:Number(n)}));
  const fixedTokens=nodes.reduce((n,item)=>n+item.tokens,0);
  return {phase:trigger,inputLimit,excessTokens:excess,estimatedInput:inputLimit+excess,fixedTokens,nodes,
    kind:fixedTokens>inputLimit?'fixed':entry.kind??'boundary'};
}
export function presentation(threadId:string,row:RunRow,entries:Row[]):RunView {
  const messages:Message[]=[],tools=new Map<string,ToolView>();
  for(const e of entries) {
    const {message}=JSON.parse(e.payload);
    const base={id:e.id,timestamp:e.timestamp};
    if(e.role==='user') messages.push({...base,role:'user',content:message.content,status:'complete'});
    if(e.role==='assistant'){
      const blocks=(message as Assistant).content;
      const content=blocks.map(v=>v.type==='text'?v.text:'').join('');
      const reasoning=blocks.map(v=>v.type==='thinking'&&!v.redacted?v.thinking:'').join('');
      messages.push({...base,role:'assistant',content,status:e.status as 'streaming'|'complete'|'partial',
        ...(reasoning&&{reasoning_content:reasoning})});
      if(e.status==='complete') blocks.filter(v=>v.type==='toolCall').forEach((v,order)=>{
        tools.set(JSON.stringify([e.id,v.id]),{assistantEntryId:e.id,assistantSeq:e.seq,afterMessageId:e.id,
          toolCallId:v.id,order,label:v.name,summary:'',status:'running'});
      });
    }
    if(e.role==='toolResult') {
      const {assistantEntryId,display,status}=JSON.parse(e.ext_data).tool;
      const key=JSON.stringify([assistantEntryId,message.toolCallId]);
      const prior=tools.get(key);
      if(prior) tools.set(key,{...prior,status,resultEntryId:e.id,label:display?.label??prior.label,summary:display?.summary??''});
    }
  }
  const budgetFailure=failure(row.context_checkpoint_json);
  return {id:row.id,threadId,agentId:row.agent_id,createdAt:row.created_at,messages,tools:[...tools.values()],
    usage:JSON.parse(row.usage),...(budgetFailure&&{budgetFailure}),...(row.status==='completed'?
      {status:row.status,finishedAt:row.finished_at!,stopReason:null}:row.status==='stopped'?
      {status:row.status,finishedAt:row.finished_at!,stopReason:row.stop_reason!}:
      {status:row.status,finishedAt:null,stopReason:null})};
}
