import type {Storage} from '../../../infra/sqlite/connection.js';
import {ensure,type ThreadRef} from '../types.js';

type Value=string|null|number;
export function statements(db:Storage) {
  const cache=new Map<string,ReturnType<Storage['prepare']>>();
  function prepare(sql:string) {
    let stmt=cache.get(sql);
    if(!stmt){stmt=db.prepare(sql);cache.set(sql,stmt);}
    return stmt;
  }
  return {
    transaction:db.transaction,
    all:<T>(sql:string,...args:Value[])=>prepare(sql).all(...args) as T[],
    get:<T>(sql:string,...args:Value[])=>prepare(sql).get(...args) as T|undefined,
    one<T>(sql:string,...args:Value[]) {
      const row=prepare(sql).get(...args);
      ensure(row,'RECORD_NOT_FOUND');
      return row as T;
    },
    change(sql:string,...args:Value[]) {
      ensure(prepare(sql).run(...args).changes===1,'WRITE_CONFLICT');
    },
  };
}
export type SQL=ReturnType<typeof statements>;
export const params=(t:ThreadRef)=>[t.sessionId,t.threadId] as const;
export const target='session_id=? AND thread_id=?';
