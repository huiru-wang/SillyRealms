import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { bindTransaction } from './transaction.js';

it('rolls back at the failing boundary, including released inner changes', () => {
  const db = new DatabaseSync(':memory:');
  const tx = bindTransaction(db);
  try {
    db.exec('create temp table sample(n integer)');
    const write = () => db.exec('insert into sample values (1)');
    const count = () => db.prepare('select count(*) as n from sample').get()?.n;
    expect(tx(() => {
      write();
      expect(() => tx(() => { write(); throw Error('inner'); })).toThrow('inner');
      return tx(() => { write(); return 42; });
    })).toBe(42);
    expect(count()).toBe(2);
    expect(() => tx(() => { tx(write); throw Error('outer'); })).toThrow('outer');
    expect(count()).toBe(2);
    let started = false;
    // @ts-expect-error async work is rejected both by TypeScript and before invocation
    expect(() => tx(async () => { started = true; })).toThrow('synchronous');
    expect(started).toBe(false);
    const disguised: () => unknown = () => { write(); return {then() { throw Error('must not call'); }}; };
    expect(() => tx(disguised)).toThrow('thenable');
    expect(count()).toBe(2);
    expect(db.isTransaction).toBe(false);
  } finally { db.close(); }
});

it('runs callbacks only after outer release and drops callbacks from rolled back savepoints',()=>{
  const db=new DatabaseSync(':memory:'),tx=bindTransaction(db),log:string[]=[];
  try{
    const queue=(id:string)=>tx(()=>id,value=>{expect(db.isTransaction).toBe(false);log.push(value);});
    tx(()=>{
      queue('first');
      expect(()=>tx(()=>{queue('lost');throw Error('inner');})).toThrow();
      expect(log).toEqual([]);
      queue('second');
    });
    expect(()=>tx(()=>{queue('lost');throw Error('outer');})).toThrow();
    expect(log).toEqual(['first','second']);
  }finally{db.close();}
});
