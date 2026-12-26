import {it,expect} from 'vitest';
import {database,t,other,start,lease,admission,answer,batch,finish,outcome} from './testing/database.js';
import {zero} from './types.js';

it('admission rolls back every write and lease release checks owner identity',async()=>{
  const {threads:s,db}=await database();
  const l=lease(s);
  expect(()=>lease(s,'r2')).toThrow('THREAD_BUSY');
  expect(()=>s.remove(t)).toThrow('THREAD_BUSY');
  const alt=lease(s,'r2',other);
  alt.release();
  db.exec("CREATE TRIGGER fail BEFORE INSERT ON entries WHEN new.type='message' BEGIN SELECT RAISE(ABORT,'fault'); END");
  expect(()=>l.record.accept(admission(l))).toThrow('fault');
  expect(s.tip(t)).toBeNull();
  expect(s.runs(t).items).toEqual([]);
  expect(s.usage(t).total).toEqual(zero());
  db.exec('DROP TRIGGER fail');
  l.release();
  const replacement=lease(s);
  l.release();
  expect(()=>l.record.accept(admission(l))).toThrow('LEASE_EXPIRED');
  replacement.record.accept(admission(replacement));
  expect(s.tip(t)?.seq).toBe(2);
});

it('freezes upper bound, latest assistant snapshot and last run status',async()=>{
  const {threads:s}=await database();
  const empty=s.history(t);
  const l=start(s);
  const first=l.record.assistant({...answer('a','begin'),status:'streaming'});
  const window=s.history(t);
  expect(l.record.assistant(answer('a','end'))).toEqual(first);
  finish(l);
  expect(empty.reader.recent(1)).toEqual([]);
  expect(empty.reader.page({view:'full'}).items).toEqual([]);
  expect(window.reader.run('r')).toMatchObject({status:'running',messages:[{content:'U'},{content:'begin'}]});
  expect(s.history(t).reader.recent(1).map(m=>m.content)).toEqual(['U','end']);
  expect(s.getRun(t,'r').messages).toHaveLength(2);
  expect(s.history(t).reader.page({view:'full'}).items[0]).toMatchObject({type:'context',role:'user',ext_data:{key:'X'}});
  const cursor=window.reader.page({view:'full',limit:1}).cursor!;
  expect(()=>window.reader.page({view:'effective',cursor})).toThrow('INVALID_CURSOR');
  expect(()=>s.history(t).reader.page({view:'full',cursor})).toThrow('INVALID_CURSOR');
  expect(()=>s.history(other).reader.run('r')).toThrow();
  expect(()=>empty.reader.run('r')).toThrow();
  s.remove(t);s.create(t);
  expect(()=>window.reader.recent(1)).toThrow();
});

it('pairs results by assistant and order, persists references, rolls summary over retained input',async()=>{
  const {threads:s}=await database();
  const l=start(s);
  const result=batch(l,'first');
  const duplicate=l.record.toolResult(result);
  expect(duplicate.inserted).toBe(false);
  expect(()=>l.record.toolResult({...result,references:[]})).toThrow('RESULT_CONFLICT');
  batch(l,'second');
  const old=s.history(t);
  const cut={summary:'S',usage:zero(),estimatedInput:400,coveredThroughEntryId:duplicate.entryId,
    firstKeptEntryId:'second',retainedInputEntryId:l.receipt.userEntryId};
  expect(()=>l.record.compaction({...cut,coveredThroughEntryId:'first'})).toThrow('INVALID_BOUNDARY');
  expect(()=>l.record.compaction({...cut,firstKeptEntryId:null})).toThrow('INVALID_BOUNDARY');
  l.record.compaction(cut);
  l.record.assistant(answer('after'));
  finish(l);
  const history=s.history(t);
  expect(old.reader.page({view:'effective'}).items.map(i=>i.seq)).toEqual([1,2,3,4,5,6]);
  const effective=history.reader.page({view:'effective'});
  expect(effective.summary?.summary).toBe('S');
  expect(effective.items.map(i=>i.seq)).toEqual([1,2,5,6,8]);
  expect(effective.items[3]?.payload).toMatchObject({references:[{ref_id:'second'},{ref_id:'second'}]});
  expect(history.reader.page({view:'full'}).items).toHaveLength(8);
  const next=start(s,'next');
  next.record.compaction({summary:'S2',usage:zero(),estimatedInput:20,firstKeptEntryId:'second',coveredThroughEntryId:duplicate.entryId});
  expect(s.history(t).reader.page({view:'effective'}).items.map(i=>i.seq)).toEqual([5,6,8,9,10]);
});

it('restarts only active runs, closes streaming and missing results exactly once',async()=>{
  const {threads:s,reopen}=await database();
  const a=start(s),b=start(s,'b',other);
  a.record.assistant({...answer('stream'),status:'streaming'});
  a.record.progress(outcome.usage);
  expect(s.markStopping(t,'r')).toBe(true);
  expect(s.markStopping(t,'r')).toBe(false);
  batch(b,'tool',false);
  const {threads:again}=reopen();
  expect(()=>lease(again)).toThrow('THREAD_BUSY');
  expect(again.host.recover().map(x=>x.stopReason)).toEqual(['cancelled','server_shutdown']);
  expect(again.host.recover()).toHaveLength(0);
  expect(again.usage(t).total.totalTokens).toBe(10);
  expect(again.history(t).reader.page({view:'full'}).items.at(-1)).toMatchObject({status:'partial'});
  expect(again.getRun(other,'b').tools).toMatchObject([{toolRef:{provider:'p',name:'test'},status:'interrupted'}]);
});

it('rolls back settlement with the outer transaction and preserves the original run position',async()=>{
  const {threads:s,db,reopen}=await database();
  const a=start(s);
  a.record.progress(outcome.usage);
  expect(()=>db.transaction(()=>{a.record.settle(outcome);throw Error('failed touch');})).toThrow();
  expect(s.usage(t).total.totalTokens).toBe(0);
  const {threads:again}=reopen();
  again.host.recover();
  const b=start(again,'next');
  finish(b);
  expect(again.fact(t,'r')?.throughSeq).toBe(2);
  expect(again.tip(t)?.seq).toBe(4);
  expect(again.usage(t).total.totalTokens).toBe(20);
});

it('run data separates owners, null, conflicts and cascade deletion while active',async()=>{
  const {threads:s,db,deleteParent}=await database();
  const l=start(s);
  const d=s.runData(t,'r','p'),otherData=s.runData(t,'r','q');
  expect(d.get('x')).toBeNull();
  expect(d.set('x',null,0).version).toBe(1);
  expect(otherData.get('x')).toBeNull();
  expect(d.get('x')).toEqual({key:'x',value:null,version:1});
  expect(()=>d.set('x',2,0)).toThrow('VERSION_CONFLICT');
  expect(d.set('x',3,1).version).toBe(2);
  expect(()=>d.delete('x',1)).toThrow('VERSION_CONFLICT');
  expect(()=>s.runData(other,'r','p').get('x')).toThrow();
  expect(s.tip(t)?.seq).toBe(2);
  deleteParent();
  expect(()=>l.record.assistant(answer('a'))).toThrow();
  expect(()=>l.record.settle(outcome)).toThrow();
  expect(()=>d.get('x')).toThrow();
  expect(db.prepare('SELECT * FROM run_data').all()).toEqual([]);
  expect(s.tip(other)).toBeNull();
  l.release();
  expect(s.host.hasLease('one')).toBe(false);
});

it('checks the approved schema, foreign keys, ordering and active uniqueness',async()=>{
  const {threads:s,db}=await database();
  const expected={
    threads:'session_id id usage created_at updated_at',
    runs:'seq id session_id thread_id agent_id status stop_reason usage context_checkpoint_json created_at finished_at',
    entries:'id session_id thread_id run_id seq parent_id type role status timestamp payload ext_data created_at updated_at',
    run_data:'run_id namespace key value version created_at updated_at',
  };
  for(const [table,columns] of Object.entries(expected)) {
    expect(db.prepare('SELECT name FROM pragma_table_info(?)').all(table).map(r=>r.name)).toEqual(columns.split(' '));
  }
  expect(()=>s.create({sessionId:'missing',threadId:'x'})).toThrow();
  const l=start(s),second=start(s,'other',other);
  expect(()=>db.exec("INSERT INTO runs(id,session_id,thread_id,agent_id,status,usage,created_at) SELECT 'bad',session_id,thread_id,agent_id,status,usage,created_at FROM runs WHERE id='r'")).toThrow();
  expect(()=>db.prepare('UPDATE entries SET parent_id=? WHERE id=?').run(second.receipt.userEntryId,l.receipt.userEntryId)).toThrow();
  const r=batch(l,'bad',false);
  expect(()=>l.record.toolResult({...r,order:1})).toThrow();
  expect(()=>l.record.toolResult({...r,status:'failed'})).toThrow();
  expect(()=>s.history(t).reader.page({view:'effective'})).toThrow();
  l.record.toolResult(r);
  finish(l);
  expect(s.host.tips([t,other]).map(r=>r.seq)).toEqual([4,2]);
  expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
});

it('deletes one formal tail atomically including summaries, tools and private run data, keeping lifetime usage',async()=>{
  const {threads:s,db}=await database();
  expect(()=>s.deleteTail(t)).toThrow('THREAD_EMPTY');
  const held=lease(s);
  expect(()=>s.deleteTail(t)).toThrow('THREAD_BUSY');
  held.release();
  const previous=start(s,'prior');
  const context={inputTokens:100,maxContextTokens:900,maxOutputTokens:64};
  const beforeEntry=previous.record.assistant(answer('before'));
  previous.record.progress(zero(),{throughEntryId:beforeEntry.entryId,compactionId:null,diagnostics:{latestContext:context}});
  finish(previous);
  const tip=s.tip(t)!;
  const l=start(s);
  const first=batch(l,'first');
  const entry=l.record.toolResult(first);
  batch(l,'second');
  l.record.compaction({summary:'discard',usage:zero(),estimatedInput:400,coveredThroughEntryId:entry.entryId,
    firstKeptEntryId:'second',retainedInputEntryId:l.receipt.userEntryId});
  const after=l.record.assistant(answer('after'));
  l.record.progress(zero(),{throughEntryId:after.entryId,compactionId:null,diagnostics:{latestContext:{...context,inputTokens:250}}});
  s.runData(t,'r','p').set('k',true);
  expect(s.markStopping(t,'r')).toBe(true);
  expect(()=>s.deleteTail(t)).toThrow('THREAD_BUSY');
  l.record.settle({...outcome,status:'stopped',stopReason:'cancelled'});
  l.release();
  const before=s.showPage(t);
  expect(()=>db.transaction(()=>{s.deleteTail(t);throw Error('touch failed');})).toThrow('touch failed');
  expect(s.showPage(t)).toEqual(before);
  expect(s.runData(t,'r','p').get('k')?.value).toBe(true);
  expect(s.deleteTail(t)).toEqual({threadId:'main',deletedRunId:'r',latestRunId:'prior',tipEntryId:tip.entryId});
  expect(s.tip(t)).toEqual(tip);
  expect(s.displayUsage(t).latestContext).toEqual(context);
  expect(s.usage(t).total.totalTokens).toBe(20);
  expect(s.history(t).reader.page({view:'effective'}).summary).toBeFalsy();
  expect(s.history(t).reader.recent(2).map(m=>m.content)).toEqual(['U','A']);
  expect(db.prepare('SELECT * FROM run_data').all()).toEqual([]);
  expect(db.prepare("SELECT * FROM entries WHERE run_id='r'").all()).toEqual([]);
  expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  expect(s.deleteTail(t)).toEqual({threadId:'main',deletedRunId:'prior',latestRunId:null,tipEntryId:null});
});

it('checks model names, order, original owner and ids independently, then recovers the suffix',async()=>{
  const {threads,reopen}=await database();
  const l=start(threads);
  const calls=['alpha','beta'].map(provider=>({id:'call-'+provider,modelName:'search_'+provider,toolRef:{provider,name:'search'}}));
  const message={role:'assistant' as const,timestamp:2,stopReason:'toolUse' as const,
    content:calls.map(({id,modelName})=>({type:'toolCall' as const,id,name:modelName,arguments:{}}))};
  const entry={messageId:'two',message,status:'complete' as const,calls};
  expect(()=>l.record.assistant({...entry,calls:calls.map(c=>({...c,modelName:'search'}))})).toThrow();
  const {entryId}=l.record.assistant(entry);
  const [a,b]=calls.map(({id,modelName,toolRef},order)=>({assistantEntryId:entryId,order,toolRef,status:'failed' as const,
    message:{role:'toolResult' as const,timestamp:3,toolName:modelName,toolCallId:id,content:[{type:'text' as const,text:'failed'}],isError:true}}));
  expect(()=>l.record.toolResult(b!)).toThrow('OUT_OF_ORDER');
  expect(()=>l.record.toolResult({...a!,toolRef:b!.toolRef})).toThrow('INVALID_PAIR');
  expect(()=>l.record.toolResult({...a!,message:{...a!.message,toolName:'search'}})).toThrow('INVALID_PAIR');
  expect(()=>l.record.toolResult({...a!,message:{...a!.message,toolCallId:b!.message.toolCallId}})).toThrow('INVALID_PAIR');
  l.record.toolResult(a!);
  const {threads:next}=reopen();
  expect(next.host.recover()).toHaveLength(1);
  expect(next.getRun(t,'r').tools).toMatchObject(calls.map(({toolRef},order)=>({order,toolRef,status:order?'interrupted':'failed'})));
  expect(next.history(t).reader.page({view:'full'}).items.slice(-2)).toMatchObject(
    calls.map(({id,modelName})=>({payload:{message:{toolCallId:id,toolName:modelName,isError:true}}})));
});
