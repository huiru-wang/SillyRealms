import {expect,it} from 'vitest';
import {createScript} from './index.js';

it('captures bounded script diagnostics only on request and keeps the flag out of the guest context',async()=>{
  const vm=createScript(`({hooks:{
    async Stop(_,ctx){
      if('captureError' in ctx||'errorLimits' in ctx||typeof exception!=='undefined')throw Error('leaked');
      throw '异步失败';
    },
    PreToolUse(){
      throw {name:'Custom',message:'x'.repeat(5000),stack:'y'.repeat(9000),secret:'hidden',toJSON(){throw Error()}};
    }
  }})`);
  const signal=new AbortController().signal;
  const req={path:['hooks','Stop'],args:[{}],signal};
  try {
    await expect(vm.call(req)).rejects.toThrow('SCRIPT_FAILED');
    await expect(vm.call({...req,captureError:true})).rejects.toEqual({name:'Error',message:'异步失败'});
    await expect(vm.call({...req,path:['hooks','PreToolUse'],captureError:true})).rejects.toEqual({
      name:'Custom',message:'x'.repeat(4096),stack:'y'.repeat(8192)
    });
  }finally{await vm.close();}
});

it('frees interrupted workers, bounded queues and pending RPC operations',async()=>{
  const vm=createScript('({ async slow(ctx){return await ctx.data.read({})}, loop(){for(;;){}} })');
  const controller=new AbortController();
  const signal=controller.signal;
  const task=vm.call({path:['loop'],signal,timeoutMs:150});
  await expect(task).rejects.toThrow('SCRIPT_CANCELLED');
  let start!:()=>void;
  const startSignal=new Promise<void>(resolve=>{start=resolve;});
  const jobs=Array.from({length:16},()=>vm.call({path:['slow'],signal,ports:{'data.read':()=>new Promise(()=>start())}}));
  const results=Promise.allSettled(jobs);
  await expect(vm.call({path:['loop'],signal})).rejects.toThrow('SCRIPT_UNAVAILABLE');
  await startSignal;
  controller.abort();
  await vm.close();
  expect((await results).every(r=>r.status==='rejected')).toBe(true);
  expect(vm.pending).toBe(0);
});
it('does not expose host globals, extra operations or the application Agent API',async()=>{
  const vm=createScript(`({hooks:{Stop(_,ctx){
    if(ctx.agent||ctx.data||ctx.history||typeof process!=='undefined'||typeof fetch!=='undefined'||typeof require!=='undefined'||typeof rpc!=='undefined')throw Error();
    return {denied:true};
  }}})`);
  const signal=new AbortController().signal;
  expect(await vm.call({path:['hooks','Stop'],signal,args:[{}]})).toBeNull();
  await vm.close();
});

it('keeps independent invocations out of the regular queue with CPU and cancellation protection',async()=>{
  const vm=createScript('({async hold(ctx){return await ctx.gate.wait({})},fast(){return 1},loop(){for(;;){}}})');
  const signal=new AbortController().signal;
  let arrived!:()=>void;
  const started=new Promise<void>(resolve=>{arrived=resolve;});
  const slow=vm.callIndependent({path:['hold'],signal,ports:{'gate.wait':()=>new Promise(()=>arrived())}});
  const stopped=expect(slow).rejects.toThrow('SCRIPT_CANCELLED');
  try{
    await started;
    expect(await vm.call({path:['fast'],signal})).toBe(1);
    await expect(vm.callIndependent({path:['loop'],signal})).rejects.toThrow('SCRIPT_FAILED');
  }finally{await vm.close();}
  await stopped;
  expect(vm.pending).toBe(0);
});
