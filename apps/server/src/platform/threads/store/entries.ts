import {randomUUID} from 'node:crypto';
import {encode,ensure,id,type RawEntry,type Row,type ThreadRef} from '../types.js';
import {params,target,type SQL} from './sql.js';

export function entries(sql:SQL,t:ThreadRef) {
  const args=params(t);
  const tip=()=>sql.get<{entryId:string;seq:number;runId:string}>(
    'SELECT id AS entryId,seq,run_id AS runId FROM entries WHERE '+target+' ORDER BY seq DESC LIMIT 1',...args)??null;
  const present=(entryId:string,seq:number)=>!!sql.get('SELECT 1 FROM entries WHERE '+target+' AND id=? AND seq=?',...args,entryId,seq);
  const byId=(entryId:string)=>sql.one<Row>('SELECT * FROM entries WHERE '+target+' AND id=?',...args,entryId);
  const at=(seq:number)=>sql.one<Row>('SELECT * FROM entries WHERE '+target+' AND seq=?',...args,seq);
  const latest=(seq:number)=>sql.get<Row>("SELECT * FROM entries WHERE "+target+" AND type='compaction' AND seq<=? ORDER BY seq DESC LIMIT 1",...args,seq);
  const priorBoundary=(upper:number)=>sql.get<{through:number|null;retained:string|null}>(
    `SELECT e.seq AS through,json_extract(c.payload,'$.retainedInputEntryId') AS retained FROM entries c
      LEFT JOIN entries e ON e.id=json_extract(c.payload,'$.coveredThroughEntryId')
        AND e.session_id=c.session_id AND e.thread_id=c.thread_id
      WHERE c.session_id=? AND c.thread_id=? AND c.type='compaction' AND c.seq<=? ORDER BY c.seq DESC LIMIT 1`,...args,upper);
  const retained=(runId:string,max:number)=>sql.one<{start:number}>(
    'SELECT min(seq) AS start FROM entries WHERE '+target+' AND run_id=? AND seq<=?',...args,runId,max).start;
  const page=(start:number,end:number,limit:number,effective:boolean)=>sql.all<Row>(
    'SELECT * FROM entries WHERE '+target+' AND seq BETWEEN ? AND ?'+
    (effective?" AND type!='compaction'":"")+' ORDER BY seq LIMIT ?',...args,start,end,limit);
  const byCall=(runId:string,assistant:string,call:string)=>sql.get<Row>(
    "SELECT * FROM entries WHERE "+target+" AND run_id=? AND type='message' AND role='toolResult' AND json_extract(ext_data,'$.tool.assistantEntryId')=? AND json_extract(payload,'$.message.toolCallId')=?",
    ...args,runId,assistant,call);
  function append(runId:string,entry:RawEntry) {
    const parent=tip();
    const seq=(parent?.seq??0)+1, entryId=id(entry.id??randomUUID()), now=Date.now();
    sql.change(`INSERT INTO entries(session_id,thread_id,run_id,id,seq,parent_id,type,role,status,timestamp,payload,ext_data,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,...args,runId,entryId,seq,parent?.entryId??null,entry.type,entry.role,entry.status,
      entry.timestamp,encode(entry.payload),encode(entry.ext_data??{}),now,now);
    return {entryId,seq};
  }
  function updateAssistant(row:Row,entry:RawEntry) {
    ensure(tip()?.entryId===row.id && entry.timestamp===row.timestamp);
    sql.change("UPDATE entries SET status=?,payload=?,ext_data=?,updated_at=? WHERE "+target+
      " AND id=? AND run_id=? AND role='assistant' AND status='streaming'",entry.status,encode(entry.payload),
      encode(entry.ext_data??{}),Date.now(),...args,row.id,row.run_id);
    return {entryId:row.id,seq:row.seq};
  }
  function lastOf(runId:string) {
    return sql.one<{seq:number;entryId:string}>('SELECT seq,id AS entryId FROM entries WHERE '+target+
      ' AND run_id=? ORDER BY seq DESC LIMIT 1',...args,runId);
  }
  function lastAssistant(runId:string) {
    return sql.get<Row>("SELECT * FROM entries WHERE "+target+
      " AND run_id=? AND type='message' AND role='assistant' ORDER BY seq DESC LIMIT 1",...args,runId);
  }
  return {tip,priorBoundary,present,at,byId,latest,retained,page,byCall,append,updateAssistant,lastOf,lastAssistant};
}
