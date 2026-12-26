import {randomUUID} from 'node:crypto';
import type {Observation,Span,NodeStatus,Meta} from '@sillyrealms/contracts/observation';
import type {Summary,NodeInfo,TraceStart} from '@sillyrealms/contracts/trace';
import type {Store} from './store.js';

const sensitive=/^(?:[a-z0-9_-]*[-_])?(?:apikey|api_key|api-key|authorization|secret|password|credentials?|access[-_]?token|refresh[-_]?token|id[-_]?token|token|cookie|binding|clientsecret|private[-_]?key|auth|proxy[-_]?url|headers|authorizationcode|sessiontoken|bearertoken)$/i;
function clean(value:string){
  return value.replace(/\b(Bearer|Basic)\s+[^\s"',;]+/gi,'$1 ***')
    .replace(/\bsk-[\w-]{8,}/g,'***')
    .replace(/((?:api[-_]?key|access[-_]?token|refresh[-_]?token|password|authorization|secret|token)["']?\s*[:=]\s*["']?)[^\s"',;&}]+/gi,'$1***')
    .replace(/(https?:\/\/)[^/\s@]+@/gi,'$1***@');
}
function encode(value:unknown){
  return JSON.stringify(value,(key,v:unknown)=>{
    if(sensitive.test(key))return '***';
    if(typeof v==='string')return clean(v);
    if(typeof v==='bigint')return String(v);
    if(v instanceof Error)return {name:v.name,message:clean(v.message)};
    return v;
  });
}
export type Write=(target:Store)=>void;
export function recorder(start:TraceStart,enqueue:(item:Summary,task?:Write)=>void):Observation{
  const {executionId,sessionId,mode}=start;
  const source={...start.source,name:clean(start.source.name)};
  const item:Summary={executionId,sessionId,mode,source,
    ...start.parentRunId&&start.parentNodeId&&{parentRunId:start.parentRunId,parentNodeId:start.parentNodeId},
    startedAt:Date.now(),endedAt:null,status:'running',reason:null,
    usage:null,agentId:null,threadId:null,agentName:null,modelId:null,revision:0,pendingNodes:0,incomplete:false};
  const active=new Map<string,Span>();
  let seq=0;
  function queue(action?:Write){
    enqueue(item,action);
  }
  queue(db=>db.insert(start,item));
  return {
    update(info){
      Object.assign(item,info);
      if(info.agentName)item.agentName=clean(info.agentName);
      queue();
    },
    begin(kind,meta={},parent){
      const nodeId=randomUUID();
      const node:NodeInfo={nodeId,parentId:parent?.nodeId??null,seq:parent?meta.index??0:++seq,startedAt:Date.now(),endedAt:null,status:'running',kind,meta};
      if(meta.participant)node.meta={...meta,participant:{...meta.participant,name:clean(meta.participant.name)}};
      item.pendingNodes++;
      const save=()=>queue(db=>db.node(executionId,node));
      save();
      function put(part:string,value:unknown){
        if(value===undefined||node.endedAt!==null)return;
        try{
          const snapshot=encode(value);
          if(snapshot!==undefined)queue(db=>db.payload(nodeId,part,snapshot+(part==='response'?'\n':'')));
        }catch{item.incomplete=true;queue();}
      }
      function end(status:Exclude<NodeStatus,'running'>='completed',extra?:Meta){
        if(node.endedAt!==null)return;
        if(extra)node.meta={...node.meta,...extra};
        node.endedAt=Date.now();node.status=status;
        item.pendingNodes--;
        active.delete(nodeId);
        save();
      }
      const span:Span={nodeId,put,end,link(childExecutionId){
        if(node.endedAt!==null)return;
        node.meta={...node.meta,childExecutionId};
        save();
      },fail(error,cancelled){
        put('error',error);
        end(cancelled?'cancelled':'failed',{error:cancelled?'CANCELLED':'FAILED'});
      }};
      if(kind!=='hook'&&kind!=='implementation')active.set(nodeId,span);
      return span;
    },
    finish(status,reason,error){
      for(const span of active.values()){
        if(error!==undefined)span.fail(error,status==='cancelled');
        else span.end(status);
      }
      item.endedAt=Date.now();item.status=status;item.reason=reason?clean(reason):null;
      queue();
    }
  };
}
