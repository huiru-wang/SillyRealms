import {it,expect} from 'vitest';
import {database,t,start,finish,answer,batch} from '../testing/database.js';
import {createThreads} from '../index.js';
import {zero} from '../types.js';

it('reads indexed tails and fixed size pages, including a batch split at row 32',async()=>{
  const {threads:s,db}=await database();
  const measurements:{rounds:number;queries:number;rows:number;bytes:number}[]=[];
  let queries=0,rows=0,bytes=0;
  const observed=createThreads({...db,prepare(sql){
    const statement=db.prepare(sql);
    return new Proxy(statement,{get(object,property){
      if(property!=='get'&&property!=='all') return Reflect.get(object,property);
      return (...args:Parameters<typeof statement.get>)=>{
        queries++;
        const result=statement[property](...args);
        for(const row of Array.isArray(result)?result:[result]) {
          if(typeof row?.payload==='string') {rows++;bytes+=Buffer.byteLength(row.payload);}
        }
        return result;
      };
    }});
  }});
  let n=0;
  for(const count of [1000,10000]) {
    db.transaction(()=>{
      while(n<count-1) {
        const item=start(s,'run-'+(++n));
        item.record.assistant(answer('a-'+n));
        finish(item);
      }
    });
    const old=s.tip(t)!;
    const anchor=s.history(t);
    if(count===1000) {
      const history=anchor.effective();
      let total=0,largest=0;
      for(const page of history.pages){total+=page.length;largest=Math.max(largest,page.length);}
      expect(total).toBe(n*3);
      expect(largest).toBe(32);
    }
    const l=start(s,'run-'+(++n));
    l.record.compaction({summary:'summary',estimatedInput:900,coveredThroughEntryId:old.entryId,
      firstKeptEntryId:l.receipt.contextIds[0]!,usage:zero()});
    for(let i=0;i<16;i++) batch(l,'batch-'+i+'-'+n);
    l.record.assistant(answer('a-'+n,'a'.repeat(100000)));
    finish(l);
    queries=rows=bytes=0;
    const history=observed.history(t);
    const items=[...history.effective().pages];
    expect(items.map(page=>page.length)).toEqual([32,3]);
    expect(history.reader.recent(1).at(-1)?.content.length).toBe(100000);
    measurements.push({rounds:count,queries,rows,bytes});
    queries=0;
    expect(observed.runs(t).items.length).toBe(5);
    expect(queries).toBe(3);
  }
  expect(measurements[0]?.rows).toBeLessThan(80);
  expect(measurements[0]?.rows).toBe(measurements[1]?.rows);
  expect(measurements[0]?.queries).toBe(measurements[1]?.queries);
  console.log('Indexed tail read',measurements);
  for(const sql of [
    "SELECT id FROM threads WHERE session_id='one' AND id='main'",
    "SELECT id FROM entries WHERE session_id='one' AND thread_id='main' ORDER BY seq DESC LIMIT 1",
    "SELECT id FROM entries WHERE session_id='one' AND thread_id='main' AND type='compaction' AND seq<=900 ORDER BY seq DESC LIMIT 1",
    "SELECT * FROM entries WHERE session_id='one' AND thread_id='main' AND seq BETWEEN 1 AND 20 ORDER BY seq",
    "SELECT id FROM runs WHERE session_id='one' AND thread_id='main' AND seq<400 ORDER BY seq DESC LIMIT 5",
  ]) {
    const plan=db.prepare('EXPLAIN QUERY PLAN '+sql).all().map(row=>row.detail).join(' ');
    expect(plan).toMatch(/SEARCH .*INDEX/);
    expect(plan).not.toMatch(/SCAN|TEMP B-TREE/);
  }
},60000);
