import {id,ensure,encode,type Json,type ThreadRef} from '../types.js';
import type {SQL} from './sql.js';

export function runData(sql:SQL,verify:()=>void,runId:string,namespace:string) {
  const args=(key:string)=>[runId,namespace,id(key)] as const;
  const where='run_id=? AND namespace=? AND key=?';
  const get=(key:string)=>{
    verify();
    const row=sql.get<{version:number;value:string}>('SELECT version,value FROM run_data WHERE '+where,...args(key));
    return row?{key,value:JSON.parse(row.value) as Json,version:row.version}:null;
  };
  function check(key:string,version?:number) {
    verify();
    const current=sql.get<{version:number}>('SELECT version FROM run_data WHERE '+where,...args(key))?.version??0;
    ensure(version===undefined||current===version,'VERSION_CONFLICT');
    return current;
  }
  return {get,
    set:(key:string,value:Json,version?:number)=>sql.transaction(()=>{
      const next=check(key,version)+1;
      sql.change(`INSERT INTO run_data(run_id,namespace,key,value,version,created_at,updated_at) VALUES(?,?,?,?,?,?,?)
        ON CONFLICT(run_id,namespace,key) DO UPDATE SET value=excluded.value,version=excluded.version,updated_at=excluded.updated_at`,
        ...args(key),encode(value),next,Date.now(),Date.now());
      return {key,value,version:next};
    }),
    delete:(key:string,version?:number)=>sql.transaction(()=>{
      if(!check(key,version)) return false;
      sql.change('DELETE FROM run_data WHERE '+where,...args(key));
      return true;
    }),
  };
}

export function dataRows(sql:SQL,target:ThreadRef) {
  return {
    at(namespace:string,key:string,runId:string){
      return sql.get<{runId:string;value:string;version:number}>(
        'SELECT d.run_id AS runId,d.value,d.version FROM run_data d JOIN runs r ON r.id=d.run_id '+
        'WHERE r.session_id=? AND r.thread_id=? AND r.id=? AND d.namespace=? AND d.key=?',
        target.sessionId,target.threadId,runId,namespace,key);
    },
    page(namespace:string,key:string,through:number,limit:number){
      return sql.all<{seq:number;runId:string;value:string;version:number}>(`
        SELECT r.seq,r.id AS runId,d.value,d.version FROM runs r
        CROSS JOIN run_data d ON d.run_id=r.id AND d.namespace=? AND d.key=?
        WHERE r.session_id=? AND r.thread_id=? AND r.seq<=?
        ORDER BY r.seq DESC LIMIT ?`,namespace,key,target.sessionId,target.threadId,through,limit);
    },
    insert(runId:string,namespace:string,key:string,value:string,version:number){
      const now=Date.now();
      sql.change('INSERT INTO run_data(run_id,namespace,key,value,version,created_at,updated_at) VALUES(?,?,?,?,?,?,?)',
        runId,namespace,key,value,version,now,now);
    },
  };
}
