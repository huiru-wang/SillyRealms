import type {ThreadUsage,RunDeletion} from '@sillyrealms/contracts/session-events';
import {drafts,type RunDataReader,type RunDataWriter} from './run-data.js';
import {sum} from './types.js';
import {presentation,failure} from './history/presentation.js';
import {randomUUID} from 'node:crypto';
import {store} from './store/index.js';
import {windowAt} from './history/window.js';
import {runView} from './history/transcript.js';
import {recorder,settle,opening} from './record.js';
import {ensure,id,pageSize,type ThreadRef,type Page,type Anchor,type WriteLease,type Usage,type Checkpoint} from './types.js';

export type {RunDataReader,RunDataWriter} from './run-data.js';
export {schema} from './store/schema.js';
export type {ThreadRef,Anchor,Page,WriteLease} from './types.js';

const key=(t:ThreadRef)=>JSON.stringify([t.sessionId,t.threadId]);
function cursorFor(owner:string,page:Page) {
  const limit=pageSize(page.limit);
  const prefix=JSON.stringify(owner)+':';
  const value=page.cursor?.slice(prefix.length)??'';
  if(page.cursor) ensure(page.cursor.startsWith(prefix) && value,'INVALID_CURSOR');
  return {limit,value,prefix};
}

// A callback keeps one history cursor even when it crosses the admission boundary.
function boundData(runId:string,check:()=>void,history:()=>RunDataReader,
  current:(prior:RunDataReader)=>Pick<RunDataWriter,'get'|'set'|'delete'>):RunDataWriter & {check():void}{
  let previous:RunDataReader|undefined;
  const prior=()=>previous??=history();
  const reader:RunDataReader={get:(key,id)=>prior().get(key,id),page:q=>prior().page(q)};
  return {check,
    get(key,target=runId){check();return target===runId?current(reader).get(key):reader.get(key,target);},
    page(query){check();return reader.page(query);},
    set(key,value,version){check();return current(reader).set(key,value,version);},
    delete(key,version){check();return current(reader).delete(key,version);},
  };
}

export function createThreads(storage:Parameters<typeof store>[0]) {
  const db=store(storage);
  const leases=new Map<string,ThreadRef>();
  const requireFree=(t:ThreadRef)=>ensure(!leases.has(key(t))&&!db.at(t).pending(),'THREAD_BUSY');
  function acquire(t:ThreadRef,runId:string,signal:AbortSignal):WriteLease {
    const s=db.at(t),token=key(t);
    id(runId);
    requireFree(t);
    const owner=s.target;
    leases.set(token,owner);
    const check=()=>ensure(leases.get(token)===owner,'LEASE_EXPIRED');
    try {
      const initial=db.transaction(()=>windowAt(s,{kind:'latest'},signal));
      const pending=drafts(runId,()=>{check();signal.throwIfAborted();});
      const release=()=>{pending.close();if(leases.get(token)===owner) leases.delete(token);};
      const runData:WriteLease['runData']=(namespace,provider,phase)=>pending.open(provider,namespace,initial.runData(namespace),phase);
      const through=initial.target.throughEntryId;
      const record=recorder(s,runId,through,check,signal,pending);
      const hookData:WriteLease['hookData']=(namespace,provider,lifetime)=>{
        const current=s.data(runId,namespace);
        let draft:RunDataWriter|undefined;
        const verify=()=>{
          lifetime.throwIfAborted();
          if(pending.admitted)ensure(s.exists(runId),'RUN_DELETED');
          else{check();signal.throwIfAborted();}
        };
        return boundData(runId,verify,()=>history(owner,{kind:'through',entryId:through},lifetime).runData(namespace),
          prior=>pending.admitted?current:draft??=pending.open(provider,namespace,prior,'hook'));
      };
      return Object.freeze({runId,history:initial,runData,hookData,record,release});
    } catch(error){leases.delete(token);throw error;}
  }
  function history(t:ThreadRef,anchor:Anchor={kind:'latest'},signal=new AbortController().signal){
    return db.transaction(()=>windowAt(db.at(t),anchor,signal));
  }
  function list(sessionId:string,page:Page={}) {
    const {limit,value,prefix}=cursorFor(sessionId,page);
    const [created,before]=value?JSON.parse(value):[Number.MAX_SAFE_INTEGER,''];
    const items=db.list(sessionId,created,before,limit+1);
    const more=items.length>limit;
    if(more) items.pop();
    const last=items.at(-1);
    return {items,...(more && last && {cursor:prefix+JSON.stringify([last.createdAt,last.id])})};
  }
  function selectPage<T>(t:ThreadRef,page:Page,project:(...args:Parameters<typeof runView>)=>T) {
    const s=db.at(t);
    s.thread();
    const {limit,value,prefix}=cursorFor(key(t),page);
    const rows=s.list(value?pageSize(Number(value)):Number.MAX_SAFE_INTEGER,limit+1);
    const more=rows.length>limit;
    if(more) rows.pop();
    const messages=s.messages(rows.map(r=>r.id));
    const groups=new Map<string,typeof messages>();
    for(const m of messages) {if(!groups.has(m.run_id)) groups.set(m.run_id,[]); groups.get(m.run_id)!.push(m);}
    return {items:rows.map(row=>project(row,groups.get(row.id)??[])),
      ...(more && {cursor:prefix+rows.at(-1)!.seq})};
  }
  function fact(t:ThreadRef,runId:string) {
    const s=db.at(t);
    const run=s.run(runId);
    if(run.finished_at===null||!s.isFormal(runId)) return null;
    const last=s.lastOf(runId);
    return {...s.target,runId,agentId:run.agent_id,status:run.status,stopReason:run.stop_reason,
      finishedAt:run.finished_at,throughEntryId:last.entryId,throughSeq:last.seq,usage:JSON.parse(run.usage) as Usage};
  }
  function recover(onSettled?:(target:ThreadRef)=>void) {
    return db.active().map(t=>db.transaction(()=>{
      const s=db.at(t),row=s.run(t.runId);
      const result=settle(s,t.runId,{status:'stopped',stopReason:'server_shutdown',usage:JSON.parse(row.usage),diagnostics:[]});
      onSettled?.(s.target);
      return result;
    }));
  }
  return {
    create(t:ThreadRef){db.create(db.at(t).target);},list,
    remove(t:ThreadRef){db.transaction(()=>{requireFree(t);db.remove(t);});},
    seed(t:ThreadRef,{agentId,content}:{agentId:string;content:string}) {
      return db.transaction(()=>{
        requireFree(t);
        const s=db.at(t);
        ensure(!s.tip(),'NOT_EMPTY');
        const runId=randomUUID(),timestamp=Date.now(),message=opening(content,timestamp);
        s.insert(runId,id(agentId),true);
        return {...s.append(runId,{type:'message',role:'assistant',timestamp,status:'complete',payload:{message}}),runId,timestamp};
      });
    },
    deleteTail(t:ThreadRef):RunDeletion {
      return db.transaction(()=>{
        const s=db.at(t);
        s.thread();
        requireFree(t);
        const tail=s.tail();
        ensure(tail,'THREAD_EMPTY');
        ensure(tail.finished_at!==null,'THREAD_BUSY');
        ensure(s.isFormal(tail.id),'OPENING_REQUIRED');
        s.deleteRun(tail.id);
        const tip=s.tip();
        return {threadId:t.threadId,deletedRunId:tail.id,latestRunId:tip?.runId??null,tipEntryId:tip?.entryId??null};
      });
    },
    tip(t:ThreadRef){const s=db.at(t);s.thread();return s.tip();},
    active(t:ThreadRef) {
      const row=db.at(t).pending();
      return row?{runId:row.id,status:row.status==='stopping'?'stopping' as const:'running' as const}:null;
    },
    acquire,history,
    markStopping(t:ThreadRef,runId:string) {
      const s=db.at(t);
      if(s.run(runId).status!=='running') return false;
      s.stop(runId);
      return true;
    },
    runs:(t:ThreadRef,page:Page={})=>selectPage(t,page,runView),
    showRun(t:ThreadRef,runId:string) {
      const s=db.at(t);
      return presentation(t.threadId,s.run(runId),s.messages([runId]));
    },
    showPage(t:ThreadRef,page:Page={}) {
      const s=db.at(t);
      const {items,cursor}=selectPage(t,page,(r,rows)=>presentation(t.threadId,r,rows));
      return {items,nextCursor:cursor??null,hasMore:!!cursor,tipEntryId:s.tip()?.entryId??null,activeRunId:s.pending()?.id??null};
    },
    getRun(t:ThreadRef,runId:string) {
      const s=db.at(t);
      return runView(s.run(runId),s.messages([runId]));
    },
    fact,
    displayUsage(t:ThreadRef):ThreadUsage {
      const s=db.at(t),active=s.pending(),checkpoint=s.checkpoint()?.context_checkpoint_json??null;
      const total=JSON.parse(s.thread().usage) as Usage;
      const latest=s.latestFinishedUsage();
      const budgetFailure=failure(checkpoint);
      return {...active?sum(total,JSON.parse(active.usage)):total,...budgetFailure&&{budgetFailure},
        latestRunUsage:latest?JSON.parse(latest.usage):null,
        latestContext:checkpoint?JSON.parse(checkpoint).diagnostics.latestContext??null:null};
    },
    usage(t:ThreadRef) {
      const s=db.at(t),active=s.pending();
      return {total:JSON.parse(s.thread().usage) as Usage,active:active?JSON.parse(active.usage) as Usage:null};
    },
    checkpoint(t:ThreadRef){
      const latest=db.at(t).checkpoint();
      return latest?{runId:latest.id,checkpoint:JSON.parse(latest.context_checkpoint_json) as Checkpoint}:null;
    },
    requireIdleTail(t:ThreadRef,runId:string){
      requireFree(t);
      ensure(db.at(t).tail()?.id===runId,'RUN_CONFLICT');
    },
    readRunData(t:ThreadRef,namespace:string,key:string,runId?:string){
      const rows=db.at(t).dataRows;
      const row=runId===undefined?rows.page(id(namespace),id(key),Number.MAX_SAFE_INTEGER,1)[0]:
        rows.at(id(namespace),id(key),id(runId));
      return row?{runId:row.runId,version:row.version,value:JSON.parse(row.value) as unknown}:null;
    },
    runData(t:ThreadRef,runId:string,namespace:string){
      const s=db.at(t),current=s.data(id(runId),namespace);
      return {...current,withHistory(entryId:string|null,signal:AbortSignal):RunDataWriter & {check():void}{
        const check=()=>{
          signal.throwIfAborted();
          ensure(s.completed(runId),'RUN_DELETED');
        };
        return boundData(runId,check,()=>history(s.target,{kind:'through',entryId},signal).runData(namespace),()=>current);
      }};
    },
    host:{recover,tips:db.tips,hasLease:(session:string)=>[...leases.values()].some(t=>t.sessionId===session)},
  };
}
export type Threads=ReturnType<typeof createThreads>;
