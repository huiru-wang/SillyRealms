import {Worker} from 'node:worker_threads';
import {z} from 'zod';

export type Ports=Record<string,(arg:unknown)=>unknown>;
type Request={path:string[];context?:object;args?:unknown[];ports?:Ports;strictPortArgs?:boolean;signal:AbortSignal;timeoutMs?:number;captureError?:boolean;maxMessageBytes?:number};
const rpc=z.strictObject({id:z.int().positive(),name:z.string(),args:z.json()});
const errorLimits={name:128,message:4096,stack:8192};
const exception=z.strictObject({
  name:z.string().max(errorLimits.name),message:z.string().max(errorLimits.message),stack:z.string().max(errorLimits.stack).optional()
});

async function run(source:string,{path,args=[],ports={},strictPortArgs,context={},captureError=false,maxMessageBytes}:Request,signal:AbortSignal){
  signal.throwIfAborted();
  const input=JSON.stringify({path,args,methods:Object.keys(ports),strictPortArgs,context,errorLimits:captureError?errorLimits:null});
  const worker=new Worker(new URL('./worker.mjs',import.meta.url),{workerData:{source,input,maxMessageBytes},execArgv:[],resourceLimits:{maxOldGenerationSizeMb:48}});
  let active=true;
  let disconnect=()=>{};
  try {
    return await new Promise<unknown>((resolve,reject)=>{
      let next=1,pending=0;
      const fail=()=>{active=false;reject(Error(signal.aborted?'SCRIPT_CANCELLED':'SCRIPT_FAILED'));};
      signal.addEventListener('abort',fail,{once:true});
      disconnect=()=>signal.removeEventListener('abort',fail);
      worker.once('exit',fail);
      worker.once('error',fail);
      worker.on('message',async packet=>{
        if(!active||signal.aborted)return;
        try{
          if(packet.kind==='overflow'){active=false;reject(Error('SCRIPT_TOO_LARGE'));return;}
          const data:unknown=JSON.parse(packet.json);
          if(packet.kind==='exception'&&captureError){
            const detail=exception.parse(data);
            active=false;reject(detail);return;
          }
          if(packet.kind==='result'&&!pending){active=false;resolve(data);return;}
          if(packet.kind!=='rpc')return fail();
          const {id,name,args}=rpc.parse(data);
          if(next++!==id||!Object.hasOwn(ports,name))return fail();
          pending++;
          let response;
          try {response={id,ok:true,value:await ports[name]!(args)};}
          catch{response={id,ok:false};}
          pending--;
          if(active&&!signal.aborted)worker.postMessage(JSON.stringify(response));
        }catch{fail();}
      });
    });
  } finally {
    active=false;disconnect();
    await worker.terminate();
  }
}

export function createScript(source:string) {
  const stop=new AbortController();
  const independent=new Set<Promise<unknown>>();
  let tail=Promise.resolve(),waiting=0;
  return {
    get pending(){return waiting+independent.size;},
    async callIndependent(req:Omit<Request,'timeoutMs'>){
      if(independent.size>=16||stop.signal.aborted)throw Error('SCRIPT_UNAVAILABLE');
      const signal=AbortSignal.any([req.signal,stop.signal]);
      signal.throwIfAborted();
      const task=run(source,req,signal);
      independent.add(task);
      try{return await task;}finally{independent.delete(task);}
    },
    async call(req:Request){
      if(waiting>=16||stop.signal.aborted)throw Error('SCRIPT_UNAVAILABLE');
      const signal=AbortSignal.any([req.signal,stop.signal,AbortSignal.timeout(req.timeoutMs??10000)]);
      signal.throwIfAborted();
      waiting++;
      const task=tail.then(()=>run(source,req,signal)).finally(()=>{waiting--;});
      tail=task.then(()=>{},()=>{});
      return task;
    },
    async close(){stop.abort();await Promise.allSettled([tail,...independent]);},
  };
}
export type Script=ReturnType<typeof createScript>;
