import type {Changed,Sources,ExecutionPage,Timeline,NodeDetail,Chunk} from '@sillyrealms/contracts/trace';
import {segment,query,type Client} from '../transport/http.js';

// Trace notifications and queries stay in this Host page.
export function traces(client:Client,sessionId:string){
  const base='/sessions/'+segment(sessionId)+'/traces';
  const get=<T>(path:string,signal:AbortSignal)=>client.call<T>(base+path,'GET',undefined,{signal});
  const listeners=new Set<(event:Changed)=>void>();
  return {
    notify(event:Changed){
      if(event.sessionId===sessionId)for(const fn of listeners)fn(event);
    },
    watch(fn:(event:Changed)=>void){
      listeners.add(fn);
      return ()=>{listeners.delete(fn);};
    },
    sources:(signal:AbortSignal)=>get<Sources>('/sources',signal),
    list:(source:string,cursor:number,signal:AbortSignal,since?:number)=>get<ExecutionPage>(query({source,cursor,limit:20,since}),signal),
    timeline:(id:string,cursor:number,signal:AbortSignal)=>get<Timeline>('/'+segment(id)+query({cursor,limit:30}),signal),
    node:(id:string,node:string,signal:AbortSignal)=>get<NodeDetail>('/'+segment(id)+'/nodes/'+segment(node),signal),
    payload:(id:string,node:string,part:string,cursor:number,signal:AbortSignal)=>
      get<Chunk>('/'+segment(id)+'/nodes/'+segment(node)+'/payload'+query({part,cursor}),signal),
  };
}
export type TraceClient=ReturnType<typeof traces>;
