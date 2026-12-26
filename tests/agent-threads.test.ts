import {expect,it,onTestFinished} from 'vitest';
import {run,createScratch,openDatabase,createSessions,sessionSchema,modelsSchema,settingsSchema,presetsSchema,createThreads,schema} from '@sillyrealms/server/testing';

const target={sessionId:'s',threadId:'main'};
const definition={id:'story',name:'Story',instructions:[],providers:['demo/p'],tools:['A','B'].map(name=>({provider:'demo/p',name})),
  context:{maxContextTokens:900,maxOutputTokens:128}};
it('drives real SQLite admission, compaction, two batches, restart and failed budget',async()=>{
  const dir=await createScratch();
  let db=openDatabase(dir);
  onTestFinished(async()=>{db.close();await dir.dispose();});
  db.exec(modelsSchema+presetsSchema+settingsSchema+sessionSchema+schema);
  const sessions=createSessions(db);
  sessions.create({id:'s',runtimeConfig:{provider:{},apiModelConfigId:null,agentId:'story'}});
  const threads=createThreads(db);
  threads.create(target);
  threads.seed(target,{agentId:'story',content:'x'.repeat(3200)});
  const control=new AbortController();
  const lease=threads.acquire(target,'run',control.signal);
  const order:string[]=[];
  let i=0;
  const outcome=await run({executionId:lease.runId,signal:control.signal,history:lease.history,record:lease.record,
    definition,input:'input',providers:[{id:'demo/p',variables(){order.push('variables');return {};},
      context(){order.push('context');return [{content:'keep',retention:'history'},{content:'temporary',retention:'temporary'}];},
      tools(){order.push('tools');return ['A','B'].map(name=>({name,parameters:{type:'object',properties:{}},description:name,
        execute(){order.push(name);return {text:'result',references:[{source:'demo/p',ref_id:name}]};}}));}}],
    model:{id:'mock',contextWindow:4096,maxTokens:200,reasoning:false,async request(q) {
      order.push(q.phase);
      expect(q.maxRetries).toEqual(0);
      const name=['','A_demo_p','B_demo_p',''][i++];
      const timestamp=Date.now();
      if(i===4) q.onPartial({role:'assistant',timestamp,stopReason:'stop',content:[{type:'text',text:'fi'}]});
      return {message:{role:'assistant',timestamp,stopReason:name?'toolUse':'stop',
        content:name?[{type:'toolCall',name,id:'same',arguments:{}}]:[{type:'text',text:i===1?'sum':'final'}]},
        usage:{inputTokens:10,outputTokens:2,totalTokens:12,cacheReadTokens:0,cacheWriteTokens:0,complete:true}};
    }}},{accepted(){order.push('accept');}});
  lease.release();
  expect(order).toEqual(['variables','context','accept','tools','compaction','initial','A','continuation','B','continuation']);
  expect(outcome).toMatchObject({status:'completed',throughSeq:9,usage:{totalTokens:48}});
  db.close();
  db=openDatabase(dir);
  const restored=createThreads(db);
  expect(restored.host.recover()).toEqual([]);
  const page=restored.history(target).reader.page({view:'effective'});
  expect(page.summary?.summary).toBe('sum');
  expect(page.items.map(i=>i.seq)).toEqual([2,3,5,6,7,8,9]);
  expect(restored.getRun(target,'run').messages.map(m=>m.content)).toEqual(['input','final']);
  expect(restored.usage(target).total.totalTokens).toBe(48);
  const after=restored.acquire(target,'stop',control.signal);
  const failed=await run({executionId:'stop',history:after.history,record:after.record,signal:control.signal,
    input:'still saved',definition,model:{id:'m',contextWindow:130,maxTokens:128,reasoning:false,request:async()=>{throw Error('unexpected');}}},
    {accepted(){}});
  after.release();
  expect(failed.stopReason).toBe('CONTEXT_WINDOW_EXCEEDED');
  expect(restored.getRun(target,'stop').checkpoint?.diagnostics.overflow).toBeDefined();
});
