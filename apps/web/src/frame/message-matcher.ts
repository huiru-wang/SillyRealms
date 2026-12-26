import {ruleLimit} from '@sillyrealms/contracts/stage';
import type {MessageMatch,MessageRule} from './rule.js';

type Job={dequeue?:()=>void;text:string;role:'user'|'assistant';rules:MessageRule[];signal:AbortSignal|undefined;resolve:(value:{matches:MessageMatch[];warning:boolean})=>void;reject:(error:Error)=>void};
const concurrency=4;
export class MessageMatcher {
  private waiting=new Set<()=>void>();
  private scheduled=0;
  // Delay creating a worker job until a slot is free. Pending views own their inputs.
  schedule(start:()=>Promise<void>){
    const launch=()=>{
      this.scheduled++;
      void start().finally(()=>{
        this.scheduled--;
        this.pump();
      });
    };
    this.waiting.add(launch);
    this.pump();
    return ()=>{this.waiting.delete(launch);};
  }
  private pump(){
    while(!this.closed&&this.scheduled<concurrency&&this.waiting.size){
      const first=this.waiting.values().next().value!;
      this.waiting.delete(first);
      first();
    }
  }
  private active=new Set<()=>void>();
  private queue:Job[]=[];
  private closed=false;
  match(text:string,role:'user'|'assistant',rules:MessageRule[],signal?:AbortSignal):Promise<{matches:MessageMatch[];warning:boolean}> {
    if(signal?.aborted)return Promise.reject(signal.reason);
    if(this.closed)return Promise.reject(Error('stage:matcher.closed'));
    if(rules.length>ruleLimit)return Promise.reject(Error('stage:matcher.rulesLimit'));
    if(this.queue.length>=100)return Promise.reject(Error('stage:matcher.queueFull'));
    if(new TextEncoder().encode(text).byteLength>1024*1024)return Promise.reject(Error('stage:matcher.inputLimit'));
    return new Promise((resolve,reject)=>{
      const job:Job={text,role,rules,resolve,reject,signal};
      job.dequeue=()=>{
        const index=this.queue.indexOf(job);
        if(index<0)return;
        this.queue.splice(index,1);
        reject(signal!.reason);
      };
      signal?.addEventListener('abort',job.dequeue,{once:true});
      this.queue.push(job);
      this.drain();
    });
  }
  private drain(){
    while(!this.closed&&this.active.size<concurrency&&this.queue.length)this.run(this.queue.shift()!);
  }
  private run(job:Job){
    if(job.dequeue)job.signal?.removeEventListener('abort',job.dequeue);
    let worker:Worker|undefined,perRule:ReturnType<typeof setTimeout>|undefined,timer:ReturnType<typeof setTimeout>|undefined;
    let remaining=job.rules,accepted:MessageMatch[]=[],warning=false,currentIndex=0,elapsed=0,start=0,done=false;
    const cancel=()=>finish(Error('stage:matcher.closed'));
    const finish=(error?:Error)=>{
      if(done)return;done=true;clearTimeout(timer);clearTimeout(perRule);worker?.terminate();this.active.delete(cancel);job.signal?.removeEventListener('abort',cancel);
      error?job.reject(error):job.resolve({matches:accepted.sort((a,b)=>a.start-b.start),warning});this.drain();
    };
    const launch=()=>{
      if(this.closed){finish(Error('stage:matcher.closed'));return;}
      if(!remaining.length||elapsed>=250){if(remaining.length)warning=true;finish();return;}
      try {worker=new Worker(new URL('./message-matcher.worker.ts',import.meta.url),{type:'module'});}
      catch {finish(Error('stage:matcher.unavailable'));return;}
      const currentWorker=worker;
      timer=setTimeout(()=>finish(Error('stage:matcher.timeout')),3000);
      worker.onmessage=event=>{
        if(done||worker!==currentWorker)return;
        if(event.data?.type==='ready'){
          clearTimeout(timer);start=performance.now();timer=setTimeout(()=>{warning=true;finish();},Math.max(1,250-elapsed));
          worker?.postMessage({text:job.text,role:job.role,rules:remaining,initial:accepted});
        } else if(event.data?.type==='rule-start'){
          currentIndex=event.data.index;clearTimeout(perRule);
          perRule=setTimeout(()=>{
            elapsed+=performance.now()-start;warning=true;clearTimeout(timer);worker?.terminate();
            remaining=remaining.slice(currentIndex+1);launch();
          },50);
        } else if(event.data?.type==='rule-end'){
          clearTimeout(perRule);warning ||= event.data.invalid===true;accepted=event.data.matches;
        } else if(event.data?.type==='result'){
          accepted=event.data.matches;finish();
        } else if(event.data?.type==='error')finish(Error('stage:matcher.outputLimit'));
      };
      worker.onerror=()=>{if(worker===currentWorker)finish(Error('stage:matcher.failed'));};
    };
    if(job.signal?.aborted)return cancel();
    job.signal?.addEventListener('abort',cancel,{once:true});
    this.active.add(cancel);launch();
  }
  close(){
    this.closed=true;this.waiting.clear();
    for(const cancel of this.active)cancel();
    this.active.clear();
    for(const job of this.queue){
      if(job.dequeue)job.signal?.removeEventListener('abort',job.dequeue);
      job.reject(Error('stage:matcher.closed'));
    }
    this.queue=[];
  }
}
