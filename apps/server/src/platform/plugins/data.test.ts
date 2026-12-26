import {expect,it,onTestFinished} from 'vitest';
import {openDatabase} from '../../infra/sqlite/connection.js';
import {createScratch} from '../../infra/files/scratch.js';
import {privateData} from './data.js';
import {schema} from './store.js';

it('uses indexed stable grouped cursors, exact row ids and optimistic replacement',async()=>{
  const dir=await createScratch();
  const db=openDatabase(dir);
  onTestFinished(async()=>{db.close();await dir.dispose();});
  db.exec(schema);
  db.exec("INSERT INTO sqlite_sequence(name,seq) VALUES('plugin_data',9007199254740992)");
  const a=privateData(db,'a'),b=privateData(db,'b');
  const group={scope:'a',scopeId:''},addr={...group,key:'k'};
  const initial=await a.set({...addr,value:null});
  expect(initial.id).toBe('9007199254740993');
  expect(await b.get(addr)).toBeNull();
  await a.set({...addr,scope:'other',value:3});
  expect((await a.get(addr))?.value).toBeNull();
  await a.set({...addr,key:'later',value:42});
  await a.set({...addr,key:'prior',sort:-1,value:'前'});
  const first=await a.list({...group,limit:2});
  expect(first.items.map(r=>r.key)).toEqual(['prior','k']);
  const q={...group,cursor:first.nextCursor!};
  expect((await a.list(q)).items[0]?.key).toBe('later');
  await expect(a.list({...q,scopeId:'bad'})).rejects.toThrow();
  await expect(b.list(q)).rejects.toThrow();
  const ifMatch={id:initial.id,version:initial.version};
  await a.set({...addr,ifMatch,value:1});
  await expect(a.set({...addr,ifMatch,value:2})).rejects.toThrow('VERSION_CONFLICT');
  await expect(a.delete({...addr,ifMatch})).rejects.toThrow('VERSION_CONFLICT');
  await a.delete(addr);
  const next=await a.set({...addr,value:false});
  expect(next.id).not.toEqual(initial.id);
  await expect(a.set({...addr,ifMatch,value:true})).rejects.toThrow('VERSION_CONFLICT');
  const plan=db.prepare(`EXPLAIN QUERY PLAN SELECT value_json FROM plugin_data
    WHERE plugin_id=? AND scope=? AND scope_id=? AND (sort,id)>(?,?) ORDER BY sort,id LIMIT ?`).all('a','a','',0,1n,50);
  expect(JSON.stringify(plan)).toContain('idx_plugin_data_list');
});
