import {parentPort,workerData} from 'node:worker_threads';
import {getQuickJS} from 'quickjs-emscripten';

const engine=await getQuickJS();
const vm=engine.newContext(),runtime=vm.runtime;
runtime.setMemoryLimit(48*1024*1024);
runtime.setMaxStackSize(512*1024);
let deadline=performance.now()+1000;
runtime.setInterruptHandler(()=>performance.now()>deadline);

function post(kind,value){
  if(vm.typeof(value)!=='string')throw Error('SCRIPT_OUTPUT');
  const json=vm.getString(value);
  if(workerData.maxMessageBytes&&Buffer.byteLength(json)>workerData.maxMessageBytes){
    parentPort.postMessage({kind:'overflow'});
    return;
  }
  parentPort.postMessage({kind,json});
}
function emit(name,fn) {
  const handle=vm.newFunction(name,fn);
  vm.setProp(vm.global,name,handle);
  handle.dispose();
}
const fail=()=>parentPort.postMessage({kind:'failed'});
emit('rpc',v=>post('rpc',v));
emit('finish',v=>post('result',v));
emit('exception',v=>post('exception',v));
emit('fail',fail);

// Keep all capabilities within the closure. The guest only receives the selected methods.
const bootstrap=`((rpc,finish,exception,fail)=>{
  delete globalThis.rpc; delete globalThis.finish; delete globalThis.exception; delete globalThis.fail;
  const parse=JSON.parse, stringify=JSON.stringify;
  const slice=Function.prototype.call.bind(String.prototype.slice);
  function report(error,limits){
    // Never serialize the thrown object or run its toJSON method.
    const detail={__proto__:null,name:'Error',message:'SCRIPT_FAILED'};
    try {
      const message=typeof error==='string'?error:error?.message;
      if(typeof message==='string')detail.message=slice(message,0,limits.message);
      const name=error?.name;
      if(typeof name==='string')detail.name=slice(name,0,limits.name);
      const stack=error?.stack;
      if(typeof stack==='string')detail.stack=slice(stack,0,limits.stack);
    }catch{}
    exception(stringify(detail));
  }
  const pending=new Map();
  let sequence=0;
  const finite=Number.isFinite;
  function jsonValue(key,value){
    if(typeof value==='undefined'||typeof value==='function'||typeof value==='symbol'||
      typeof value==='number'&&!finite(value))throw Error('OPERATION_REJECTED');
    return value;
  }
  function port(name,strict){
    return args=>new Promise((resolve,reject)=>{
      const id=sequence+1;
      const packet=stringify({name,id,args:args??null},strict?jsonValue:undefined);
      sequence=id;
      pending.set(id,{resolve,reject});
      rpc(packet);
    });
  }
  function freeze(x){
    if(x&&typeof x==='object'){
      for(const child of Object.values(x))freeze(child);
      Object.freeze(x);
    }
    return x;
  }
  function methods(x){
    return Object.keys(x).map(key=>{
      if(typeof x[key]!=='function')throw Error();
      return key;
    });
  }
  function inspect(entry){
    if(!entry||typeof entry!=='object'||Array.isArray(entry)||Object.keys(entry).some(k=>!['provider','hooks'].includes(k)))throw Error();
    for(const x of [entry.provider,entry.hooks,entry.provider?.tools])
      if(x!==undefined&&(!x||typeof x!=='object'||Array.isArray(x)))throw Error();
    const {tools,...capabilities}=entry.provider??{};
    return {provider:methods(capabilities),tools:methods(tools??{}),hooks:methods(entry.hooks??{})};
  }
  async function start(entry,input){
    const {path,args,context,methods,strictPortArgs,errorLimits}=parse(input);
    if(path.length===0)return finish(stringify(inspect(entry)));
    const ctx={...context,signal:{aborted:false,throwIfAborted(){}}};
    for(const name of methods){
      const [group,operation]=name.split('.');
      (ctx[group]??={})[operation]=port(name,strictPortArgs);
    }
    let handler=entry;
    for(const key of path){
      if(!Object.hasOwn(handler,key))throw Error();
      handler=handler[key];
    }
    let value;
    try {value=await handler(...freeze(args),freeze(ctx));}
    catch(error){return errorLimits?report(error,errorLimits):fail();}
    if(pending.size)throw Error();
    finish(stringify(path[0]==='hooks'?null:value??null));
  }
  return (entry,json)=>{
    if(entry!==null)return void start(entry,json).catch(()=>fail());
    const {id,ok,value}=parse(json);
    const pair=pending.get(id);pending.delete(id);
    if(ok)pair.resolve(value);else pair.reject(Error('OPERATION_REJECTED'));
  };
})(rpc,finish,exception,fail)`;
const dispatch=vm.unwrapResult(vm.evalCode(bootstrap));
function step(entry,json){
  deadline=performance.now()+1000;
  const input=vm.newString(json);
  try{
    vm.unwrapResult(vm.callFunction(dispatch,vm.undefined,entry,input)).dispose();
    for(;;){
      if(performance.now()>deadline)throw Error('SCRIPT_TIMEOUT');
      const result=runtime.executePendingJobs(32);
      if(result.error){result.error.dispose();throw Error('SCRIPT_FAILED');}
      if(!result.value)break;
    }
  }catch{fail();}
  finally{input.dispose();}
}
parentPort.on('message',json=>step(vm.null,json));
try {
  const entry=vm.unwrapResult(vm.evalCode('"use strict";(\n'+workerData.source+'\n)','entry.js'));
  step(entry,workerData.input);
  entry.dispose();
}catch{fail();}
