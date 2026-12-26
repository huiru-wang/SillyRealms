import type {Storage} from '../../infra/sqlite/connection.js';
import type {Summary,NodeInfo,ExecutionPage,Timeline,NodeDetail,Chunk,Sources} from '@sillyrealms/contracts/trace';

function required<T>(value:T|undefined):T{
  if(!value)throw Error('TRACE_NOT_FOUND');
  return value;
}
function parse<T>(json:unknown):T{return JSON.parse(String(json)) as T;}
export function query(db:Storage,failed:(session:string,execution?:string)=>boolean){
  function summary(raw:unknown){
    const item=parse<Summary>(raw);
    if(failed(item.sessionId,item.executionId))item.incomplete=true;
    return item;
  }
  function execution(sid:string,id:string){
    return required(db.prepare('SELECT summary,supported FROM trace_executions WHERE session_id=? AND execution_id=?').get(sid,id));
  }
  function node(sid:string,id:string,nodeId:string){
    return required(db.prepare(`SELECT n.info FROM trace_nodes n JOIN trace_executions e ON n.execution_id=e.execution_id
      WHERE e.session_id=? AND n.execution_id=? AND n.node_id=?`).get(sid,id,nodeId));
  }
  return {
    sources(sid:string):Sources{
      const rows=db.prepare(`SELECT count(*) AS n,summary,max(ordinal) FROM trace_executions
        WHERE session_id=? GROUP BY source_id ORDER BY max(ordinal) DESC`).all(sid);
      return {items:rows.map(r=>({source:summary(r.summary).source,count:Number(r.n)})),incomplete:failed(sid)};
    },
    list(sid:string,source:string|undefined,cursor:number,limit:number,since?:number):ExecutionPage{
      const latest=Number(db.prepare('SELECT max(changed) AS n FROM trace_executions WHERE session_id=?').get(sid)?.n??0);
      // Changes have their own cursor so a long-running execution can move off the first page.
      if(since!==undefined){
        const updates=db.prepare(`SELECT summary,changed FROM trace_executions WHERE session_id=? AND changed>?
          ${source?'AND source_id=?':''} ORDER BY changed LIMIT ?`).all(sid,since,...source?[source]:[],limit+1);
        const more=updates.length>limit?Number(updates[limit-1]!.changed):null;
        const items=updates.slice(0,limit).map(r=>summary(r.summary)).sort((a,b)=>b.startedAt-a.startedAt);
        return {items,watermark:more??latest,cursor:more};
      }
      const rows=db.prepare(`SELECT ordinal,summary FROM trace_executions WHERE session_id=?
        ${source?'AND source_id=?':''}
        ${cursor?'AND (started_at,ordinal)<(SELECT started_at,ordinal FROM trace_executions WHERE session_id=? AND ordinal=?)':''}
        ORDER BY started_at DESC,ordinal DESC LIMIT ?`).all(sid,...source?[source]:[],...cursor?[sid,cursor]:[],limit+1);
      return {watermark:latest,items:rows.slice(0,limit).map(r=>summary(r.summary)),cursor:rows.length>limit?Number(rows[limit-1]!.ordinal):null};
    },
    timeline(sid:string,id:string,cursor:number,limit:number):Timeline{
      const row=execution(sid,id);
      const triggered=db.prepare('SELECT DISTINCT hook FROM trace_nodes WHERE execution_id=? AND hook IS NOT NULL').all(id);
      const rows=db.prepare(`SELECT info,seq FROM trace_nodes WHERE execution_id=? AND parent_id IS NULL AND seq>? ORDER BY seq LIMIT ?`).all(id,cursor,limit+1);
      return {execution:summary(row.summary),supported:parse<string[]>(row.supported),triggered:triggered.map(r=>String(r.hook)),
        items:rows.slice(0,limit).map(r=>parse<NodeInfo>(r.info)),cursor:rows.length>limit?Number(rows[limit-1]!.seq):null};
    },
    detail(sid:string,id:string,nodeId:string):NodeDetail{
      const info=parse<NodeInfo>(node(sid,id,nodeId).info);
      const children=db.prepare('SELECT info FROM trace_nodes WHERE execution_id=? AND parent_id=? ORDER BY seq').all(id,nodeId);
      const parts=db.prepare('SELECT part,chunks FROM trace_payloads WHERE node_id=? ORDER BY rowid').all(nodeId);
      return {node:info,children:children.map(r=>parse<NodeInfo>(r.info)),parts:parts.map(r=>String(r.part)),chunks:Object.fromEntries(parts.map(r=>[String(r.part),Number(r.chunks)]))};
    },
    payload(sid:string,id:string,nodeId:string,part:string,cursor:number):Chunk{
      node(sid,id,nodeId);
      const rows=db.prepare(`SELECT content,position FROM trace_payload_chunks WHERE node_id=? AND part=? AND position>=?
        ORDER BY position LIMIT 65`).iterate(nodeId,part,cursor);
      let content='',next=cursor;
      for(const r of rows){
        if(next-cursor>=64||content.length>=32768)return {content,through:next,cursor:next};
        if(r.position!==next)throw Error('TRACE_NOT_FOUND');
        content+=String(r.content);next++;
      }
      if(next===cursor)throw Error('TRACE_NOT_FOUND');
      return {content,through:next,cursor:null};
    }
  };
}
