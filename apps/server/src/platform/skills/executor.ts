import {createScript} from '../../infra/script/index.js';
import {bytesOf,decode,limit,type BoundSkill,type Entry} from './discovery.js';

type Waiter={instance:string;start():void};
export function scheduler(){
  const running=new Set<string>(),waiting:Waiter[]=[];
  function drain(){
    while(running.size<2){
      const index=waiting.findIndex(w=>!running.has(w.instance));
      if(index<0)return;
      waiting.splice(index,1)[0]!.start();
    }
  }
  async function schedule<T>(instance:string,signal:AbortSignal,run:()=>Promise<T>){
    signal.throwIfAborted();
    if(waiting.length>=64||waiting.filter(w=>w.instance===instance).length>=16)return {status:'busy'} as const;
    await new Promise<void>((resolve,reject)=>{
      const cancel=()=>{
        const index=waiting.indexOf(item);
        if(index>=0)waiting.splice(index,1);
        reject(signal.reason);
      };
      const item={instance,start(){
        signal.removeEventListener('abort',cancel);
        running.add(instance);
        resolve();
      }};
      waiting.push(item);
      signal.addEventListener('abort',cancel,{once:true});
      drain();
    });
    try{signal.throwIfAborted();return await run();}
    finally{running.delete(instance);drain();}
  }
  return schedule;
}
export type Schedule=ReturnType<typeof scheduler>;
export async function execute(schedule:Schedule,s:BoundSkill,entry:Entry,input:object,caller:AbortSignal){
  const signal=AbortSignal.any([caller,s.signal,AbortSignal.timeout(10000)]);
  const unavailable={status:'unavailable'} as const,large={status:'too_large'} as const;
  if(Buffer.byteLength(JSON.stringify(input))>limit)return large;
  try{
    return await schedule(s.instance,signal,async()=>{
      let source:string;
      try{source=decode(await bytesOf(s,entry,signal));}
      catch{signal.throwIfAborted();return unavailable;}
      let remaining=2*1024*1024,tooLarge=false,missing=false;
      async function resource(path:unknown){
        signal.throwIfAborted();
        const file=s.entries.find(e=>e.path===path&&(e.kind==='reference'||e.kind==='asset'));
        if(!file)throw Error('INVALID_RESOURCE');
        if(file.bytes>remaining){tooLarge=true;throw Error('RESOURCE_TOO_LARGE');}
        remaining-=file.bytes;
        try{return await bytesOf(s,file,signal);}
        catch(error){missing=true;throw error;}
      }
      const vm=createScript(source);
      try{
        const result=await vm.call({path:['run'],args:[input],ports:{
          'resources.readText':async path=>decode(await resource(path)),
          'resources.readBytes':async path=>(await resource(path)).toString('base64'),
        },signal,maxMessageBytes:limit});
        signal.throwIfAborted();
        return tooLarge?large:missing?unavailable:{status:'ok' as const,result};
      }catch(error){
        signal.throwIfAborted();
        if(tooLarge||error instanceof Error&&error.message==='SCRIPT_TOO_LARGE')return large;
        if(missing)return unavailable;
        throw error;
      }finally{await vm.close();}
    });
  }catch(error){
    caller.throwIfAborted();
    if(s.signal.aborted)return unavailable;
    throw error;
  }
}
