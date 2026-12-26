import type {Context} from 'hono';
import type {Hub} from './subscriptions.js';
import {ok,failure} from './response.js';

export type Track=<T>(task:Promise<T>)=>Promise<T>;
type Send=(name:string,data:Readonly<Record<string,unknown>>)=>void;
export function events(signal:AbortSignal,start:(send:Send,finish:()=>void)=>()=>void) {
  const encoder=new TextEncoder();
  let cancel=()=>{};
  const body=new ReadableStream<Uint8Array>({
    start(controller){
      let done=false;
      let release=()=>{};
      // The stream is already closed when the reader invokes cancel().
      cancel=()=>{
        if(done)return;
        done=true;
        signal.removeEventListener('abort',end);
        release();
      };
      const end=()=>{
        if(done)return;
        cancel();
        controller.close();
      };
      if(signal.aborted)return end();
      signal.addEventListener('abort',end,{once:true});
      const send:Send=(name,data)=>{
        if(done)return;
        if((controller.desiredSize??0)<=0)return end();
        controller.enqueue(encoder.encode('event: '+name+'\ndata: '+JSON.stringify(data)+'\n\n'));
      };
      controller.enqueue(encoder.encode(': connected\n\n'));
      release=start(send,end);
      if(done)release();
    },
    cancel(){cancel();},
  },{highWaterMark:256});
  return new Response(body,{headers:{'Content-Type':'text/event-stream','Cache-Control':'no-store','X-Accel-Buffering':'no'}});
}
type Work=(signal:AbortSignal,send:Send,observe:(hub:Hub,sid:string,runId:string)=>void)=>Promise<Record<string,unknown>>;
export function requestFlow(track:Track,c:Context,work:Work) {
  if(!c.req.header('accept')?.includes('text/event-stream'))
    return work(c.req.raw.signal,()=>{},()=>{}).then(value=>ok(value));
  const abort=new AbortController();
  const signal=AbortSignal.any([abort.signal,c.req.raw.signal]);
  return events(signal,(send,end)=>{
    let unsubscribe=()=>{};
    const job=work(signal,send,(hub,id,run)=>{
      unsubscribe=hub.listen(id,notice=>{
        if(!('provider' in notice)||notice.provider!=='platform')return;
        const {event,data}=notice;
        if(data.runId===run&&/^run\.(delta|tool|usage|summarizing|summarized)$/.test(event))send(event,data);
      });
    });
    track(job.then(value=>send('result',value),error=>send('error',failure(error).body)).finally(end));
    return ()=>{unsubscribe();abort.abort();};
  });
}
