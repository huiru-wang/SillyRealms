import type {ProviderEvent} from '@sillyrealms/contracts/session-events';

type Data=Readonly<Record<string,unknown>>;
type Notice=ProviderEvent | {provider:'platform';event:string;data:Data} | {control:'trace.changed'|'session.deleted'|'plugins.changed';data:Data};
type Listener=(notice:Notice)=>void;
export function subscriptions(){
  const rooms=new Map<string,Set<Listener>>();
  function listen(id:string,fn:Listener){
    const group=rooms.get(id)??new Set<Listener>();
    rooms.set(id,group);
    group.add(fn);
    return ()=>{if(group.delete(fn)&&!group.size)rooms.delete(id);};
  }
  function dispatch(id:string,notice:Notice){
    const group=rooms.get(id);
    if(!group)return;
    for(const send of group) {
      try{send(notice);}catch{group.delete(send);}
    }
    if(!group.size&&rooms.get(id)===group)rooms.delete(id);
  }
  function deliver(id:string,event:string,data:Data){
    dispatch(id,{provider:'platform',event,data});
  }
  return {
    listen,deliver,
    pluginsChanged(){for(const id of rooms.keys())dispatch(id,{control:'plugins.changed',data:{}});},
    publish(event:string,data:Data){
      if(typeof data.sessionId!=='string')return;
      if(event==='session.deleted')dispatch(data.sessionId,{control:event,data});
      else deliver(data.sessionId,event,data);
    },
    trace(data:Data & {sessionId:string}){dispatch(data.sessionId,{control:'trace.changed',data});},
    publishProvider(notice:ProviderEvent){dispatch(notice.data.sessionId,notice);},
  };
}
export type Hub=ReturnType<typeof subscriptions>;
