import {encode,sum,zero,type ThreadRef,type Row,type RunRow,type Usage,type Checkpoint} from '../types.js';
import {type SQL,target,params} from './sql.js';

export function catalog(sql:SQL) {
  return {
    list:(session:string,created:number,id:string,limit:number)=>sql.all<{id:string;createdAt:number;updatedAt:number}>(
      'SELECT id,created_at AS createdAt,updated_at AS updatedAt FROM threads WHERE session_id=? AND (created_at,id)<(?,?) ORDER BY created_at DESC,id DESC LIMIT ?',
      session,created,id,limit),
    create:(t:ThreadRef)=>sql.change('INSERT INTO threads(session_id,id,usage,created_at,updated_at) VALUES(?,?,?,?,?)',
      ...params(t),encode(zero()),Date.now(),Date.now()),
    remove:(t:ThreadRef)=>sql.change('DELETE FROM threads WHERE session_id=? AND id=?',...params(t)),
    active:()=>sql.all<ThreadRef & {runId:string}>(
      "SELECT session_id AS sessionId,thread_id AS threadId,id AS runId FROM runs WHERE status IN ('running','stopping') ORDER BY seq"),
    tips:(items:readonly ThreadRef[])=>sql.all<ThreadRef & {entryId:string|null;seq:number|null}>(
      `SELECT t.session_id AS sessionId,t.id AS threadId,e.id AS entryId,e.seq FROM json_each(?) p
       JOIN threads t ON t.session_id=json_extract(p.value,'$.sessionId') AND t.id=json_extract(p.value,'$.threadId')
       LEFT JOIN entries e ON e.id=(SELECT id FROM entries WHERE session_id=t.session_id AND thread_id=t.id ORDER BY seq DESC LIMIT 1)`,encode(items)),
  };
}

export function runs(sql:SQL,t:ThreadRef) {
  const args=params(t);
  const active="status IN ('running','stopping')";
  const thread=()=>sql.one<{usage:string}>('SELECT usage FROM threads WHERE session_id=? AND id=?',...args);
  const run=(runId:string)=>sql.one<RunRow>('SELECT * FROM runs WHERE '+target+' AND id=?',...args,runId);
  const tail=()=>sql.get<{id:string;finished_at:number|null}>(
    'SELECT id,finished_at FROM runs WHERE '+target+' ORDER BY seq DESC LIMIT 1',...args);
  const pending=()=>sql.get<RunRow>('SELECT * FROM runs WHERE '+target+' AND '+active,...args);
  const latestFinishedUsage=()=>sql.get<{usage:string}>(
    'SELECT usage FROM runs WHERE '+target+' AND finished_at IS NOT NULL ORDER BY seq DESC LIMIT 1',...args);
  const checkpoint=()=>sql.get<{id:string;context_checkpoint_json:string}>(
    'SELECT id,context_checkpoint_json FROM runs WHERE '+target+' AND context_checkpoint_json IS NOT NULL ORDER BY seq DESC LIMIT 1',...args);
  const isFormal=(runId:string)=>!!sql.get("SELECT id FROM entries WHERE "+target+
    " AND run_id=? AND type='message' AND role='user'",...args,runId);
  function insert(runId:string,agentId:string,opening=false) {
    const now=Date.now();
    sql.change('INSERT INTO runs(session_id,thread_id,id,agent_id,status,usage,created_at,finished_at) VALUES(?,?,?,?,?,?,?,?)',
      ...args,runId,agentId,opening?'completed':'running',encode(zero()),now,opening?now:null);
  }
  function deleteRun(runId:string) {
    sql.change('DELETE FROM runs WHERE '+target+' AND id=?',...args,runId);
    sql.change('UPDATE threads SET updated_at=max(updated_at+1,?) WHERE session_id=? AND id=?',Date.now(),...args);
  }
  function stop(runId:string) {
    sql.change("UPDATE runs SET status='stopping' WHERE "+target+" AND id=? AND status='running'",...args,runId);
  }
  function progress(runId:string,usage:Usage,checkpoint?:Checkpoint) {
    sql.change('UPDATE runs SET usage=?,context_checkpoint_json=coalesce(?,context_checkpoint_json) WHERE '+target+' AND id=? AND '+active,
      encode(sum(zero(),usage)),checkpoint?encode(checkpoint):null,...args,runId);
  }
  function finish(runId:string,reason:string|null,usage:Usage,checkpoint:Checkpoint|null) {
    const now=Date.now();
    sql.change('UPDATE runs SET status=?,stop_reason=?,usage=?,finished_at=?,context_checkpoint_json=coalesce(?,context_checkpoint_json) WHERE '+
      target+' AND id=? AND '+active,reason===null?'completed':'stopped',reason,encode(sum(zero(),usage)),now,
      checkpoint?encode(checkpoint):null,...args,runId);
    sql.change('UPDATE threads SET usage=?,updated_at=? WHERE session_id=? AND id=?',
      encode(sum(JSON.parse(thread().usage),usage)),now,...args);
  }
  const list=(before:number,limit:number)=>sql.all<RunRow>('SELECT * FROM runs WHERE '+target+
    ' AND seq<? ORDER BY seq DESC LIMIT ?',...args,before,limit);
  const messages=(ids:string[],through=Number.MAX_SAFE_INTEGER)=>ids.length?sql.all<Row>(
    "SELECT * FROM entries INDEXED BY entries_by_run WHERE "+target+" AND run_id IN (SELECT value FROM json_each(?)) AND seq<=? AND type='message' ORDER BY seq",
    ...args,encode(ids),through):[];
  const dialogue=(ids:string[],through:number)=>ids.length?sql.all<Row>(
    "SELECT id,run_id,role,type,timestamp,payload FROM entries INDEXED BY entries_by_run WHERE "+target+
    " AND run_id IN (SELECT value FROM json_each(?)) AND seq<=? AND type='message' AND role IN ('user','assistant') ORDER BY seq",
    ...args,encode(ids),through):[];
  const exists=(runId:string)=>!!sql.get('SELECT 1 FROM runs WHERE '+target+' AND id=?',...args,runId);
  const completed=(runId:string)=>!!sql.get("SELECT 1 FROM runs WHERE "+target+" AND id=? AND status='completed'",...args,runId);
  return {exists,completed,dialogue,run,thread,tail,pending,latestFinishedUsage,checkpoint,isFormal,insert,deleteRun,stop,progress,finish,list,messages};
}
