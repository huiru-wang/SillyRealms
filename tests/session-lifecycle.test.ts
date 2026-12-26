import {expect,it,vi} from 'vitest';
import type {HookInputs} from '@sillyrealms/server/testing';
import {environment,input,observer,type Query} from './fixtures/session-sources.js';

function watch({runtime,thread}:Awaited<ReturnType<typeof environment>>) {
  const names:string[]=[],stops:HookInputs['Stop'][]=[];
  const listen=(name:string)=>()=>{names.push(name);};
  const held:boolean[]=[];
  runtime.register('watch',{hooks:{
    UserPromptSubmit:listen('prompt'),RunAccepted:listen('accepted'),MessageCommitted:msg=>names.push(msg.role),
    PreModelRequest:listen('pre'),PostModelRequest:listen('post'),PreCompact:listen('preCompact'),PostCompact:listen('postCompact'),
    PreToolUse:listen('tool'),PostToolUse:listen('result'),Interrupt:listen('interrupt'),
    Stop:msg=>{names.push('stop');held.push(thread.host.hasLease(msg.sessionId));stops.push(msg);},
  }});
  return {names,stops,held};
}
function defer<T>() {
  let resolve!:(value:T)=>void;
  const promise=new Promise<T>(done=>{resolve=done;});
  return {resolve,promise};
}
async function paused() {
  const env=await environment();
  const {services}=env;
  const pause=defer<void>(),request=defer<Query>();
  const original=services.bindText;
  services.bindText=async(id,signal)=>{
    const model=await original(id,signal);
    return {...model,async request(q) {
      request.resolve(q);
      await pause.promise;
      return model.request(q);
    }};
  };
  return {...env,pause,request,...watch(env)};
}
it('commits once before inference, reuses bindings for compaction and tool loops and releases before Stop',async()=>{
  const env=await environment();
  const {thread,target,runtime,script,order,open,events}=env;
  env.add();
  const {names,stops,held}=watch(env);
  const log=vi.spyOn(console,'error').mockImplementation(()=>{});
  runtime.register('observer',{hooks:{UserPromptSubmit(){throw Error('isolated');},MessageCommitted:()=>new Promise(()=>{}),
    RunAccepted:()=>Promise.reject(Error('isolated')),PreToolUse:()=>({deny:true})}});
  thread.seed(target,{agentId:'story',content:'x'.repeat(3200)});
  script.push('','t1_demo_p1','t4_demo_p3');
  let receipt:string[]=[];
  const result=await open().run({input:input.input},{accepted(r){receipt=r.contextIds;}});
  expect(receipt).toHaveLength(2);
  expect(result.status).toBe('completed');
  expect(names).toEqual(['prompt','accepted','user','preCompact','pre','post','postCompact',
    'pre','post','assistant','tool','result','toolResult','pre','post','assistant','tool','result','toolResult','pre','post','assistant','stop']);
  expect(held).toEqual([false]);
  expect(stops[0]).toMatchObject({throughSeq:10,versions:{'demo/p1':1,'demo/p2':1,'demo/p3':1},status:'completed',usage:{totalTokens:28}});
  expect(events.map(e=>e.name)).toContain('run.summarized');
  expect(events.at(-1)?.name).toBe('run.completed');
  expect(order('bind')).toEqual(['demo/p1','demo/p2','demo/p3']);
  expect(order('context')).toEqual(['demo/p1','demo/p2']);
  expect(order('ui')).toEqual([]);
  expect(log).toHaveBeenCalledTimes(2);
  log.mockRestore();
});
it('holds the credential before async work and separates observer disconnect, stop and reentry',async()=>{
  const {open,thread,runtime,target,request,pause,stops,names}=await paused();
  const rt=open(),controller=new AbortController();
  const run=rt.run(input,observer,controller.signal);
  await expect(rt.run(input,observer)).rejects.toThrow('THREAD_BUSY');
  const q=await request.promise;
  controller.abort();
  expect(q.signal.aborted).toBe(false);
  const active=(await open().describe()).main.activeRun!;
  expect(active.status).toBe('running');
  expect(thread.history(target).reader.recent(1)[0]?.content).toBe('test');
  expect(()=>runtime.removeThread('s','main')).toThrow('MAIN_THREAD_REQUIRED');
  runtime.createThread('s','other');
  const second=open().run({...input,threadId:'other'},observer);
  await expect(open().stop('other',active.runId)).rejects.toThrow();
  const first=open().stop('main',active.runId);
  const again=open().stop('main',active.runId);
  const view=open().describe();
  await Promise.all([first,again]);
  expect((await view).main.activeRun?.status).toBe('stopping');
  expect((await run).status).toBe('stopped');
  pause.resolve();
  expect((await second).status).toBe('completed');
  expect(stops.map(s=>s.status)).toEqual(['stopped','completed']);
  expect(names.filter(n=>n==='interrupt')).toHaveLength(1);
  expect((await open().describe()).main.activeRun).toBeNull();
  await expect(open().stop('main',active.runId)).rejects.toThrow();
  runtime.removeThread('s','other');
});
it('does not switch running targets when settings change and scopes duplicate thread names',async()=>{
  const {sessions,runtime,open,thread,request,pause,target,stops,id}=await paused();
  const rt=open();
  const first=rt.run(input,observer);
  await request.promise;
  sessions.create({id:'b',runtimeConfig:{apiModelConfigId:id,agentId:'b',provider:{}}});
  thread.create({...target,sessionId:'b'});
  const second=runtime.getSessionRuntime('b').run({input:'another'},observer);
  runtime.patch('s',{agentId:'new',expectedAgentId:'story'});

  pause.resolve();
  await Promise.all([first,second]);
  expect(stops.map(s=>s.agentId).sort()).toEqual(['b','story']);
  expect(open().target.runtimeConfig.agentId).toBe('new');
  expect(thread.runs(target).items).toHaveLength(1);
});
it('keeps the pre-admission snapshot across retirement but respects cancellation and shutdown',async()=>{
  const env=await environment();
  const {open,thread,target,add,runtime}=env;
  const {stops}=watch(env);
  const off=add();
  const controller=new AbortController();
  const first=open().run(input,observer,controller.signal);
  controller.abort();
  await expect(first).rejects.toThrow();
  const second=open().run(input,observer);
  off[0]!();
  expect((await second).status).toBe('completed');
  const tip=thread.tip(target);
  expect(tip).not.toBeNull();
  const last=open().run(input,observer);
  await runtime.close();
  await expect(last).rejects.toThrow();
  expect(thread.host.hasLease('s')).toBe(false);
  expect(thread.tip(target)).toEqual(tip);
  expect(stops).toHaveLength(1);
});
it('rolls back failed settlement and recovers once without emitting a false terminal event',async()=>{
  const env=await environment();
  const {thread,target,open,events,sessions,add}=env;
  const {stops}=watch(env);
  add();
  const original=sessions.touch;
  sessions.touch=()=>{throw Error('WRITE_FAILED');};
  await expect(open().run(input,observer)).rejects.toThrow('WRITE_FAILED');
  const runId=thread.active(target)!.runId;
  expect(thread.fact(target,runId)).toBeNull();
  expect(thread.usage(target).total.totalTokens).toBe(0);
  expect(events.at(-1)?.name).toBe('storage.error');
  expect(thread.host.recover(t=>original(t.sessionId))).toHaveLength(1);
  expect(thread.host.recover()).toEqual([]);
  expect(thread.fact(target,runId)?.status).toBe('stopped');
  expect(thread.history(target).reader.page({view:'effective'}).items.filter(i=>i.type==='context')).toHaveLength(2);
  expect(stops).toEqual([]);
});
it('allows deletion during generation and refuses late writes',async()=>{
  const {open,sessions,thread,request,pause,stops}=await paused();
  const run=open().run(input,observer);
  await request.promise;
  sessions.remove('s');
  expect(thread.host.hasLease('s')).toBe(true);
  pause.resolve();
  await expect(run).rejects.toThrow();
  expect(thread.host.hasLease('s')).toBe(false);
  expect(stops).toEqual([]);
});
it('reads the latest thread for temporary inference and writes a separate run namespace without touching selection',async()=>{
  const env=await environment();
  const {open,thread,target,runtime,requests,add,id,calls,order,sessions}=env;
  const {names}=watch(env);
  add();
  await open().run(input,observer);
  const first=thread.tip(target)!;
  await open().run({input:'later',threadId:'main'},observer);
  const before=sessions.get('s');
  calls.length=names.length=0;
  const answer=await open().execute({...input,tools:[]});
  expect(order('tools')).toEqual([]);
  expect(JSON.stringify(requests.at(-1)?.messages)).toContain('later');
  expect(names).toEqual(['pre','post']);
  thread.runData(target,first.runId,'demo/p').set('a',answer.text,0);
  expect(sessions.get('s')).toEqual(before);
  expect(thread.runs(target).items).toHaveLength(2);
  runtime.createThread('s','other');
  await open().execute({...input,threadId:'other'});
  expect(JSON.stringify(requests.at(-1)?.messages)).not.toContain('later');
  calls.length=names.length=0;
  await runtime.execute({...input,modelConfigId:id});
  expect(order('bind')).toEqual([]);
  expect(JSON.stringify(requests.at(-1)?.messages)).not.toContain('later');
  await expect(runtime.execute({...input,modelConfigId:id,threadId:'main'})).rejects.toThrow('SESSION_REQUIRED');
  calls.length=0;
  await open().complete({messages:[{role:'user',content:'<%= literal %>'}]});
  expect(requests.at(-1)?.messages).toMatchObject([{role:'user',content:'<%= literal %>'}]);
  expect(calls).toEqual(['model:'+id]);
  expect(names).toEqual([]);
});
it.each(['execute','complete'])('cancels %s on disconnect',async mode=>{
  const {open,request,pause,stops}=await paused();
  const control=new AbortController();
  const task=mode==='execute'?open().execute(input,{},control.signal):open().complete({messages:[{role:'user',content:'hi'}]},undefined,control.signal);
  await request.promise;
  control.abort();
  await expect(task).rejects.toThrow();
  pause.resolve();
  expect(stops).toEqual([]);
});

it('scopes native draft handles to their phase and rejects late operations before admission',async()=>{
  const {open,definition,runtime,target,thread}=await environment();
  const id='demo/source';
  Object.assign(definition,{providers:[id],tools:[],instructions:[]});
  let late!:()=>void,earlier!:()=>void;
  const checks:string[]=[];
  runtime.register(id,{source:{id,title:id,tools:[],runDataNamespace:id,available:()=>true,
    bind(_,binding){
      const a=binding.variablesRunData!,b=binding.runData!;
      if(!('set' in a&&'set' in b))throw Error();
      return {provider:{id,variables(){
        a.set('count',1);
        earlier=()=>a.set('count',0);
        return {};
      },context(){
        try{earlier();}catch{checks.push('variables expired');}
        b.set('count',2,1);
        late=()=>b.delete('count');
        return [];
      }}};
    }}
  });
  const result=await open().run(input,observer);
  expect(late).toThrow('PHASE_EXPIRED');
  expect(thread.runData(target,result.runId,id).get('count')?.version).toBe(2);
  expect(checks).toEqual(['variables expired']);
  await runtime.close();
});

it('expires ordinary hook storage on return and retains the old binding across replacement, independently of the original request',async()=>{
  const {runtime,open,thread,target}=await environment();
  const id='demo/retained',source={id,title:id,tools:[],available:()=>true,runDataNamespace:'plugin/'+id};
  let write!:()=>void,late!:()=>void;
  const gate=defer<void>();
  runtime.register(id,{source,hooks:{
    UserPromptSubmit(_,ctx){
      ctx.runData!.set('pre',true);
      write=()=>ctx.runData!.set('expired',1);
    },
    async Stop(input,ctx){
      if(ctx.runData!.get('pre')?.value!==true)throw Error('MISSING_PRE');
      late=()=>ctx.runData!.set('late',input.runId);
      await gate.promise;
    }
  }});
  const first=await open().run(input,observer);
  expect(write).toThrow();
  const original=late;
  const second=await open().run(input,observer);
  original();
  const rows=(runId:string)=>thread.runData(target,runId,source.runDataNamespace);
  expect(rows(first.runId).get('late')?.value).toBe(first.runId);
  expect(rows(second.runId).get('late')).toBeNull();
  runtime.prepareRegistration(id,{source},true)();
  late();
  expect(rows(second.runId).get('late')?.value).toBe(second.runId);
  gate.resolve();
  await new Promise(resolve=>setImmediate(resolve));
  expect(late).toThrow();
  await runtime.close();
});
