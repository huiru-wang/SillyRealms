import { isAbsolute, join } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { bindTransaction, type Transaction } from './transaction.js';

export type Statements = Pick<DatabaseSync,'prepare'|'exec'>;
export type Storage = Statements & {transaction:Transaction};
export interface Database {
  transaction: Transaction;
  close(): void;
}
export type Connection = Database & Statements & {backup(path:string):Promise<number>};

export function openDatabase({ root,file='probe.sqlite' }: { readonly root: string;file?:'probe.sqlite'|'trace.sqlite'|'application.sqlite' }): Connection {
  if (!isAbsolute(root)) throw new Error('Expected absolute database root');
  const db = new DatabaseSync(join(root,file));
  try {
    db.exec('PRAGMA foreign_keys=ON');
    const transaction = bindTransaction(db);
    transaction(() => {
      if (db.prepare('SELECT 1 AS ready').get()?.ready !== 1 ||
          db.prepare('PRAGMA foreign_keys').get()?.foreign_keys !== 1) {
        throw new Error('SQLite not ready');
      }
    });
    let closed = false;
    return {
      transaction,
      backup: path => backup(db, path),
      prepare:db.prepare.bind(db), exec:db.exec.bind(db),
      close() {
        if (closed) return;
        closed = true;
        db.close();
      },
    };
  } catch (cause) {
    try { db.close(); }
    catch (error) { throw new AggregateError([cause, error], 'SQLite initialization and close failed', { cause }); }
    throw cause;
  }
}
