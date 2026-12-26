import type { DatabaseSync } from 'node:sqlite';
import { types } from 'node:util';

type SyncValue<T> = T extends PromiseLike<unknown> ? never : T;
export type Transaction = <T>(work: () => T & SyncValue<T>, committed?: (result:T)=>void) => T;

export function bindTransaction(db: DatabaseSync): Transaction {
  let sequence = 0;
  let depth=0;
  const pending:(()=>void)[]=[];
  return <T>(work: () => T, committed?: (result:T)=>void): T => {
    if (types.isAsyncFunction(work)) throw new TypeError('Expected synchronous transaction');
    const name = 'sr_tx_' + ++sequence;
    db.exec('SAVEPOINT ' + name);
    const mark=pending.length;
    depth++;
    let result:T;
    try {
      result = work();
      if (result !== null && (typeof result === 'object' || typeof result === 'function')
          && 'then' in result && typeof result.then === 'function') {
        throw new TypeError('Unexpected thenable in transaction');
      }
      db.exec('RELEASE ' + name);
    } catch (cause) {
      pending.length=mark;
      // SQLite may already have rolled back the entire transaction on SQLITE_FULL.
      if (!db.isTransaction) throw cause;
      try {
        db.exec('ROLLBACK TO ' + name);
        db.exec('RELEASE ' + name);
      } catch (cleanup) {
        throw new AggregateError([cause, cleanup], 'Rollback failed', { cause });
      }
      throw cause;
    } finally {depth--;}
    if(committed)pending.push(()=>committed(result));
    if(!depth&&pending.length)for(const notify of pending.splice(0))notify();
    return result;
  };
}
