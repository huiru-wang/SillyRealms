import type {HookEvents,HookInputs} from '@sillyrealms/contracts/hooks';
import type {Span} from '@sillyrealms/contracts/observation';
import {eventProvider,hookEmission,type HookEvent} from '@sillyrealms/contracts/session-events';

export type PublishProvider=(notice:HookEvent)=>void;
type Attempt={event:string|null;bytes:number;result:string};

export function bindHookEvents(id:string,input:HookInputs[keyof HookInputs],signal:AbortSignal,
  publish?:PublishProvider,span?:Span,check?:()=>void){
  const {sessionId,threadId}=input;
  if(!sessionId)return;
  const target={sessionId,...threadId&&{threadId},...'runId' in input&&{runId:input.runId}};
  const attempts:Attempt[]|undefined=span?[]:undefined;
  let active=true;

  const events:HookEvents=Object.freeze({
    async emit(raw:unknown){
      if(!active)throw Error('HOOK_EXPIRED');
      let event:string|null=null;
      function reject(reason:string):never{
        attempts?.push({event,bytes:0,result:reason});
        throw Error(reason);
      }
      if(signal.aborted)return reject('HOOK_EXPIRED');
      const provider=eventProvider.safeParse(id);
      if(!provider.success)return reject('INVALID_PROVIDER');
      const parsed=hookEmission.safeParse(raw);
      if(!parsed.success){
        if(raw&&typeof raw==='object'){
          const name=Object.getOwnPropertyDescriptor(raw,'event')?.value;
          if(typeof name==='string')event=name;
        }
        return reject(parsed.error.issues.some(issue=>issue.path[0]==='event')?'INVALID_EVENT_NAME':'INVALID_EVENT');
      }
      event=parsed.data.event;
      const notice={provider:provider.data,event,data:{...target,timestamp:Date.now(),payload:parsed.data.data}};
      if(signal.aborted)return reject('HOOK_EXPIRED');
      try{check?.();}catch{return reject('RUN_DELETED');}
      try{publish?.(notice);}catch{return reject('PUBLISH_FAILED');}
      if(attempts)attempts.push({event,bytes:Buffer.byteLength(JSON.stringify(notice)),result:'accepted'});
    },
  });
  return {
    session:{sessionId,events},
    close(){
      if(!active)return;
      active=false;
      if(attempts?.length)span?.put('events',{provider:id,...target,count:attempts.length,attempts});
    }
  };
}
