import type {StoryExpansion} from '@sillyrealms/contracts/session';
import type {Changed} from '@sillyrealms/contracts/trace';
import {readView,readPrepared} from '@sillyrealms/contracts/frame';
import {readSessionEvent,type RunPage,type SessionEvent} from '@sillyrealms/contracts/session-events';
import type {ComponentSource,ComponentDeclaration} from '@sillyrealms/contracts/stage';
import {segment,type Client} from '../transport/http.js';
import {open} from '../transport/sse.js';
type Loaded=ComponentSource & {version:string;binding:{ownerKind:'world'|'plugin';ownerId:string;token:string}};
// A manual toggle can be followed immediately by another toggle or leaving the stage.
// Keep writes ordered across mounts, without tying them to the old frame's lifetime.
const expansionWrites=new WeakMap<Client,Map<string,Promise<void>>>();
export function session(client:Client,id:string,signal:AbortSignal){
  let writes=expansionWrites.get(client);
  if(!writes)expansionWrites.set(client,writes=new Map());
  const path='/sessions/'+segment(id);
  return {
    async observe(changed:(event:Changed)=>void,pluginsChanged:()=>void){
      const stream=await open(await client.request(path+'/events','GET',undefined,{signal},true));
      return (fn:(e:SessionEvent)=>void)=>stream((event,data)=>{
        if(event==='trace.changed')changed(data as Changed);
        else if(event==='plugins.changed')pluginsChanged();
        else if(event==='session.event')fn(readSessionEvent(data,id));
        else throw Error('UNKNOWN_EVENT');
      });
    },
    read:async(cancel:AbortSignal=signal)=>readView(await client.call(path,'GET',undefined,{signal:AbortSignal.any([signal,cancel])}),id),
    async prepare(options:{enter?:boolean}={}){
      if(options.enter)await writes.get(id);
      return readPrepared(await client.call(path+'/ui/prepare','POST',options,{signal}),id);
    },
    saveExpansion(key:keyof StoryExpansion,expanded:boolean){
      const save=()=>client.call<void>(path,'PATCH',{[key]:expanded},{keepalive:true});
      const pending=(writes.get(id)??Promise.resolve()).then(save);
      const settled=pending.catch(()=>{}).finally(()=>{
        if(writes.get(id)===settled)writes.delete(id);
      });
      writes.set(id,settled);
      return pending;
    },
    history:()=>client.call<RunPage>(path+'/threads/main/runs','GET',undefined,{signal}),
    patch:(change:object)=>client.call<import('@sillyrealms/contracts/session').Session>(path,'PATCH',change,{signal}),
    components:(providerId:string,components:ComponentDeclaration[],version:string,cancel:AbortSignal)=>client.call<Loaded[]>(path+'/providers/components','POST',{providerId,components,version},{signal:AbortSignal.any([signal,cancel])}),
  };
}
