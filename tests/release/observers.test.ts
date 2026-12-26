import {expect,it,vi} from 'vitest';
import {mounted,pack} from '../fixtures/plugins/index.js';
import {observer,environment} from '../fixtures/session-sources.js';
import type {HookInputs} from '@sillyrealms/server/testing';

it('publishes an observer without a provider and never delivers further calls after disable',async()=>{
  const {runtime,plugins,open,definition,requests}=await mounted();
  Object.assign(definition,{providers:[],tools:[],instructions:[]});
  const id='test/observer';
  const meta={specVersion:"0.1",id,name:'Observe',version:'1.0.0',
    runtime:{entry:'quickjs',path:'runtime/main.js',hooks:['Stop']}};
  const stop=`({hooks:{Stop(input,ctx){
    if(input.status==='completed'&&ctx.sessionId===input.sessionId&&!ctx.agent&&!ctx.history&&ctx.pluginData?.set&&ctx.runData?.get)
      throw Error('isolated')
  }}})`;
  const log=vi.spyOn(console,'error').mockImplementation(()=>{});
  try{
    const other=vi.fn(()=>({deny:true}));
    runtime.register('peer',{hooks:{Stop:other}});
    const installed=await plugins.install(await pack(meta,stop));
    expect(plugins.list()[0]?.manifest?.runtime?.hooks).toEqual(['Stop']);
    expect((await open().prepare()).ui).toEqual({});
    await open().execute({agentId:'story',input:'temp'});
    expect(other).not.toHaveBeenCalled();
    expect((await open().run({input:'line'},observer)).status).toBe('completed');
    await vi.waitFor(()=>expect(log).toHaveBeenCalledWith({code:'HOOK_FAILED',id,name:'Stop'}));
    expect(log).toHaveBeenCalledTimes(1);
    expect(other).toHaveBeenCalledTimes(1);
    expect(installed.enabled).toBe(true);
    await plugins.enabled(id,false);
    expect(runtime.hasExtension(id)).toBe(false);
    expect((await open().run({input:'line'},observer)).status).toBe('completed');
    expect(other).toHaveBeenCalledTimes(2);
    expect(requests).toHaveLength(3);
    expect(log).toHaveBeenCalledTimes(1);
  }finally{log.mockRestore();}
},20000);

it('matches omitted and explicit main across acceptance, model binding, notifications and settlement',async()=>{
  async function invoke(threadId?:'main'){
    const {runtime,thread,target,open,events,requests,order,add,script}=await environment();
    add();script.push('t1_demo_p1');
    const calls:string[]=[];
    const on=(name:keyof HookInputs)=>(input:HookInputs[keyof HookInputs],ctx:object)=>{
      calls.push([name,input.threadId,input.agentId,'agent' in ctx].join('/'));
      return {deny:true};
    };
    runtime.register('probe',{hooks:{UserPromptSubmit:on('UserPromptSubmit'),RunAccepted:on('RunAccepted'),
      PreToolUse:on('PreToolUse'),PostToolUse:on('PostToolUse'),PreModelRequest:on('PreModelRequest'),
      PostModelRequest:on('PostModelRequest'),Stop:on('Stop'),MessageCommitted:on('MessageCommitted')}});
    const result=await open().run({input:'same',...threadId&&{threadId}},observer);
    expect(result.status).toBe('completed');
    expect(calls.length).toBeGreaterThan(8);
    expect(calls.every(c=>c.endsWith('/main/story/false'))).toBe(true);
    expect(thread.runs(target).items).toHaveLength(1);
    return {calls,events:events.map(e=>e.name),models:order('model').length,bindings:order('bind'),
      phases:requests.map(q=>[q.phase,q.tools.map(t=>t.name)]),
      history:thread.history(target).reader.page({view:'full'}).items.map(row=>[row.type,row.role,'message' in row.payload?row.payload.message.content:row.payload])};
  }
  expect(await invoke()).toEqual(await invoke('main'));
});

it('keeps accepting turns while a saturated hook worker retires',async()=>{
  const {runtime,plugins,open,definition,requests}=await mounted();
  Object.assign(definition,{providers:[],tools:[],instructions:[],context:{maxContextTokens:90000,maxOutputTokens:500}});
  const id='test/backlog';
  const info={specVersion:"0.1",id,name:'Observer',version:'1.0.0',
    runtime:{entry:'quickjs',path:'runtime/main.js',hooks:['PreModelRequest']}};
  const log=vi.spyOn(console,'error').mockImplementation(()=>{});
  try{
    const healthy=vi.fn();
    runtime.register('unrelated',{hooks:{PreModelRequest:healthy}});
    await plugins.install(await pack(info,'({hooks:{PreModelRequest(){while(true){}}}})'));
    const calls=await Promise.all(Array.from({length:20},(_,i)=>open().execute({agentId:'story',input:String(i)})));
    expect(calls.every(c=>c.text==='output')).toBe(true);
    expect(healthy).toHaveBeenCalledTimes(20);
    expect(log.mock.calls.filter(([e])=>e.code==='HOOK_FAILED'&&e.id===id).length).toBeGreaterThanOrEqual(4);
    await plugins.enabled(id,false);
    expect((await open().run({input:'after'},observer)).status).toBe('completed');
    expect(healthy).toHaveBeenCalledTimes(21);
    expect(requests).toHaveLength(21);
  }finally{log.mockRestore();}
},20000);
