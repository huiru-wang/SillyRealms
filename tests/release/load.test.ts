import {expect,it} from 'vitest';
import {execFileSync} from 'node:child_process';
import {createThreads} from '@sillyrealms/server/testing';
import {environment,observer} from '../fixtures/session-sources.js';

const empty={inputTokens:0,outputTokens:0,totalTokens:0,cacheReadTokens:0,cacheWriteTokens:0,complete:true};
const zero=JSON.stringify(empty);
for(const count of [100,10000,100000])it('keeps bounded reads after compaction at '+count,async()=>{
  const {db,target,add,order,source,open,runtime,requests,services,deps}=await environment();
  const insertRun=db.prepare("INSERT INTO runs(id,session_id,thread_id,agent_id,status,usage,created_at,finished_at) VALUES(?,'s','main','story','completed',?,0,1)");
  const insertEntry=db.prepare("INSERT INTO entries(id,session_id,thread_id,run_id,seq,parent_id,type,role,status,timestamp,payload,created_at,updated_at) VALUES(?,'s','main',?,?,?,?,?,?,1,?,1,1)");
  const payload=JSON.stringify({message:{timestamp:1,role:'assistant',content:[{type:'text',text:'story'}],stopReason:'stop'}});
  const summary=JSON.stringify({summary:'short',estimatedInput:1,usage:empty,coveredThroughEntryId:'e'+(count-5),firstKeptEntryId:null});
  db.transaction(()=>{
    for(let i=1;i<=count;i++){
      const compact=i===count-4;
      insertRun.run('r'+i,zero);
      insertEntry.run('e'+i,'r'+i,i,i===1?null:'e'+(i-1),compact?'compaction':'message',compact?null:'assistant',compact?null:'complete',compact?summary:payload);
    }
  });
  const queries:{query:string;args:unknown[]}[]=[];
  const plans=new Set<string>();
  let rows=0,bytes=0;
  const withTrace=createThreads({...db,prepare(query){
    const statement=db.prepare(query);
    if(query.startsWith('DELETE FROM runs')){
      const deletion=db.prepare('EXPLAIN QUERY PLAN '+query).all().map(row=>String(row.detail));
      expect(deletion.some(p=>/SCAN (runs|entries|run_data)\b/.test(p))).toBe(false);
    }
    if(!query.startsWith('SELECT'))return statement;
    const detail=db.prepare('EXPLAIN QUERY PLAN '+query).all().map(row=>String(row.detail));
    detail.forEach(plan=>plans.add(plan));
    if(query.includes('run_id IN'))expect(detail.join()).toContain('entries_by_run (session_id=? AND thread_id=? AND run_id=?');
    return new Proxy(statement,{get(stmt,field){
      if(field!=='all'&&field!=='get')return Reflect.get(stmt,field);
      return (...args:Parameters<typeof stmt.all>)=>{
        if(process.env.SR_SQL_STEPS)queries.push({query,args});
        const result=stmt[field](...args);
        if(result){rows+=Array.isArray(result)?result.length:1;bytes+=Buffer.byteLength(JSON.stringify(result));}
        return result;
      };
    }});
  }});
  const samples:number[]=[];
  for(let i=0;i<20;i++){
    queries.length=0;rows=bytes=0;
    const start=performance.now();
    const h=withTrace.history(target);
    expect(h.reader.recent(2)).toHaveLength(2);
    expect(h.reader.page({view:'effective'}).items.map(r=>r.seq)).toEqual([count-3,count-2,count-1,count]);
    expect(withTrace.runs(target,{limit:2}).items).toHaveLength(2);
    samples.push(performance.now()-start);
    expect(rows).toBeLessThan(40);
    expect(bytes).toBeLessThan(10000);
  }
  expect([...plans].some(p=>/SCAN (entries|runs)\b/.test(p))).toBe(false);
  if(process.env.SR_SQL_STEPS){
    const steps=execFileSync('python3',['-c',`
import json,sqlite3,sys
db=sqlite3.connect('file:'+sys.argv[1]+'/probe.sqlite?mode=ro',uri=True)
count=0
def tick():
 global count
 count+=1
 return 0
db.set_progress_handler(tick,1)
for row in json.load(sys.stdin):
 db.execute(row['query'],row['args']).fetchall()
print(sqlite3.sqlite_version,count)
`,deps.root],{input:JSON.stringify(queries),encoding:'utf8'});
    console.log('SQLite VM',count,steps.trim());
  }
  add();
  const bind=services.bindText;
  const first:number[]=[];
  let begin=0;
  services.bindText=async (...args)=>{
    const model=await bind(...args);
    return {...model,async request(query){const r=await model.request(query);first.push(performance.now()-begin);return r;}};
  };
  for(const extra of [0,100]){
    for(let i=0;i<extra;i++){
      const id='extra'+i;runtime.register(id,{source:source(id,[])});
    }
    const n=order('bind').length;
    begin=performance.now();
    const result=await open().run({input:'next'},observer);
    expect(result.status).toBe('completed');
    expect(order('bind').slice(n)).toEqual(['demo/p1','demo/p2','demo/p3']);
  }
  expect(requests.length).toBe(2);
  expect(order('variables')).toEqual(['demo/p1','demo/p2','demo/p1','demo/p2']);
  samples.sort((a,b)=>a-b);
  console.log('history sample',JSON.stringify({count,rows,bytes,n:20,p50:samples[9],p95:samples[18],
    first,requests:requests.length,variableCalls:order('variables').length,peakRSS:process.resourceUsage().maxRSS,plans:[...plans]}));
  rows=bytes=0;
  const deleted=withTrace.deleteTail(target);
  expect(deleted.latestRunId).toBeTruthy();
  expect(deleted.tipEntryId).toBeTruthy();
  expect(rows).toBeLessThan(8);
  expect(bytes).toBeLessThan(1500);
  expect([...plans].some(p=>/SCAN (entries|runs)\b/.test(p))).toBe(false);
  console.log('tail deletion',JSON.stringify({count,rows,bytes}));
},60000);
