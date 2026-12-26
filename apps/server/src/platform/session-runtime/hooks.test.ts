import {expect,it,vi} from 'vitest';
import type {Observation,NodeStatus} from '@sillyrealms/contracts/observation';
import {registry} from './hooks.js';
import {completionTasks} from './run-completed.js';
import type {CompletionSource} from './bind.js';

it.each([
  {handlers:[],expected:'completed'},
  {handlers:['completed','completed'],expected:'completed'},
  {handlers:['failed','failed'],expected:'failed'},
  {handlers:['failed','completed'],expected:'partialFailure'},
  {handlers:['failed','cancelled'],expected:'partialFailure'},
  {handlers:['completed','cancelled'],expected:'partialFailure'},
  {handlers:['cancelled','cancelled'],expected:'partialFailure'}
])('summarizes $handlers as $expected after all handlers settle',async({handlers,expected})=>{
  const reg=registry();
  handlers.forEach((status,i)=>reg.register(String(i),{hooks:{Interrupt(){
    if(status==='failed')throw Error('failed');
  }}}));
  const results:NodeStatus[]=[];
  const summary=vi.fn();
  const trace:Observation={
    begin(kind,meta){
      const index=meta?.index??0;
      return {nodeId:String(index),put(){},
        end(status='completed',extra){
          if(kind==='hook')summary(status,extra?.count);
          else results[index-1]=status;
        },
        fail(_,cancelled){results[index-1]=cancelled?'cancelled':'failed';}
      };
    },
    update(){},finish(){}
  };
  const plan=reg.acquire(handlers.map((_,i)=>String(i)));
  plan.dispatch('Interrupt',{agentId:'a',executionId:'r',mode:'run',runId:'r',sessionId:'s',threadId:'t',timestamp:0},trace);
  if(handlers.some(status=>status!=='failed'))expect(summary).not.toHaveBeenCalled();
  handlers.forEach((status,i)=>{if(status==='cancelled')plan.bound.get(String(i))!.abort.abort();});
  await Promise.resolve();
  plan.release();
  expect(results).toEqual(handlers);
  expect(summary).toHaveBeenCalledExactlyOnceWith(expected,handlers.length);
});

const identity={executionId:'first',agentId:'a',sessionId:'s',threadId:'main',timestamp:1,mode:'run' as const};
const change={event:'state.changed',data:{version:1}};
it('scopes each notification to its own callback and original target, even without trace',async()=>{
  const send=vi.fn(),reg=registry(send);
  let release!:()=>void;
  const held=new Promise<void>(resolve=>{release=resolve;});
  const old: (()=>Promise<void>)[]=[];
  const noSession=vi.fn();
  reg.register('sillyrealms/world',{hooks:{
    UserPromptSubmit(_,ctx){
      old.push(()=>ctx.events!.emit(change));
      return ctx.events!.emit(change);
    },
    async Interrupt(input,ctx){
      const emit=()=>ctx.events!.emit(change);
      old.push(emit);
      if(input.runId==='first')await held;
      await emit();
    },
    PreModelRequest(_,ctx){noSession(Object.keys(ctx));},
  }});
  const plan=reg.acquire(['sillyrealms/world']);
  plan.dispatch('UserPromptSubmit',{...identity,input:'x'});
  plan.dispatch('Interrupt',{...identity,runId:'first'});
  plan.dispatch('Interrupt',{...identity,sessionId:'other',threadId:'side',executionId:'next',runId:'next'});
  plan.dispatch('PreModelRequest',{mode:'execute',agentId:'a',timestamp:1,executionId:'temp',modelId:'m',phase:'initial',requestIndex:0});
  expect(noSession).toHaveBeenCalledWith(['signal','captureError']);
  release();
  await held;
  await Promise.resolve();
  expect(send.mock.calls.map(([v])=>v)).toEqual([
    {provider:'sillyrealms/world',event:change.event,data:{sessionId:'s',threadId:'main',timestamp:expect.any(Number),payload:change.data}},
    {provider:'sillyrealms/world',event:change.event,data:{sessionId:'other',threadId:'side',runId:'next',timestamp:expect.any(Number),payload:change.data}},
    {provider:'sillyrealms/world',event:change.event,data:{sessionId:'s',threadId:'main',runId:'first',timestamp:expect.any(Number),payload:change.data}},
  ]);
  for(const emit of old)await expect(emit()).rejects.toThrow('HOOK_EXPIRED');
  expect(send).toHaveBeenCalledTimes(3);
});
it('drains retained emitters across retirement and expires them on return, failure or shutdown',async()=>{
  const send=vi.fn(),reg=registry(send),input={...identity,runId:'first'};
  const log=vi.spyOn(console,'error').mockImplementation(()=>{});
  try{
    for(const action of ['return','throw','abort','replace','shutdown']){
      let emit!:()=>Promise<void>;
      const off=reg.register('test/quest',{hooks:{Interrupt(_,ctx){
        emit=()=>ctx.events!.emit(change);
        if(action==='throw')throw Error('failed');
        if(action!=='return')return new Promise<void>(resolve=>ctx.signal.addEventListener('abort',()=>resolve(),{once:true}));
      }}});
      const plan=reg.acquire(['test/quest']);
      plan.dispatch('Interrupt',input);
      plan.release();
      const replacement=action==='replace'?reg.prepareRegistration('test/quest',{hooks:{}},true)():undefined;
      if(action==='abort')off();
      if(action==='abort'||action==='replace'){
        await emit();
        const next=reg.acquire(['test/quest']);
        expect(next.bound.get('test/quest')?.hooks?.Interrupt).toBeUndefined();
        next.release();
      }
      reg.close();
      await expect(emit()).rejects.toThrow('HOOK_EXPIRED');
      off();
      replacement?.();
    }
    expect(send).toHaveBeenCalledTimes(2);
  }finally{log.mockRestore();}
});

it('consumes a bound run and source once even if the completion is dispatched twice',async()=>{
  const scheduler=completionTasks({threads:{runData:()=>{
    const data={get:()=>null,set:(key:string,value:unknown)=>({key,value:String(value),version:1}),delete:()=>false};
    return {...data,withHistory:()=>({...data,check(){},page:()=>({items:[]})})};
  }}});
  const calls=vi.fn(async()=>({message:{role:'assistant' as const,stopReason:'stop' as const,content:[{type:'text' as const,text:'OK'}],timestamp:1}}));
  const source:CompletionSource={id:'demo/test',kind:'plugin',participant:{id:'demo/test',name:'Test'},namespace:'plugin/demo/test',
    signal:new AbortController().signal,handle:(_,ctx)=>ctx.agent.complete({instruction:'inspect'})};
  const log=vi.spyOn(console,'error').mockImplementation(()=>{});
  const dispatch=()=>scheduler.dispatch([source,source],{...identity,runId:'first',userText:'test',assistantText:'reply'},null,{
    model:{id:'m',contextWindow:2000,maxTokens:100,reasoning:false,request:calls},
    messages:[],tools:[],limit:1000,options:{maxOutputTokens:100},assistantText:'reply'
  });
  dispatch();dispatch();
  await expect.poll(()=>calls.mock.calls.length).toBe(1);
  dispatch();
  await new Promise<void>(resolve=>setImmediate(resolve));
  await scheduler.close();
  expect(calls).toHaveBeenCalledTimes(1);
  expect(log).toHaveBeenCalledWith(expect.objectContaining({id:'demo/test',code:'AGENT_CALL_LIMIT_EXCEEDED'}));
  log.mockRestore();
});
