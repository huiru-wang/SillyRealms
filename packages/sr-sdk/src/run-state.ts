import type {Runtime,Owner} from './runtime.js';
import type {RunStateTarget,RunField,StateAPI} from './types.js';

type Read={path:string;owner:Owner;api:StateAPI;signal:AbortSignal;resolve:(row:RunField)=>void;reject:(error:unknown)=>void};
const batches=new WeakMap<Runtime,Map<string,Read[]>>();

// A frame can render fields from several components at once. Keep the request
// bound to a live owner and discard only the fields whose readers went away.
async function flush(target:RunStateTarget,batch:Read[]){
  const live=()=>batch.filter(r=>!r.signal.aborted&&!r.owner.signal.aborted);
  const readers=live(),first=readers[0];
  if(!first)return;
  const stop=new AbortController();
  const cancel=()=>{if(!live().length)stop.abort();};
  for(const r of readers)r.signal.addEventListener('abort',cancel,{once:true});
  try{
    const paths=[...new Set(readers.map(r=>r.path))];
    const rows=await first.api.query(target,paths,{signal:stop.signal});
    const lookup=new Map(rows.map(row=>[row.path,row]));
    for(const r of live()){
      const row=lookup.get(r.path);
      if(row)r.resolve(row);else r.reject(Error('INVALID_STATE_RESPONSE'));
    }
  }catch(error){
    if(first.owner.signal.aborted&&live().length)return flush(target,live());
    for(const r of live())r.reject(error);
  }finally{
    for(const r of readers)r.signal.removeEventListener('abort',cancel);
  }
}
export function readRunField(runtime:Runtime,owner:Owner,api:StateAPI,sessionId:string,target:RunStateTarget,path:string,signal:AbortSignal){
  let groups=batches.get(runtime);
  if(!groups){groups=new Map();batches.set(runtime,groups);}
  const key=JSON.stringify([sessionId,target.runId]);
  const batch=groups.get(key)??[];
  if(!batch.length){
    groups.set(key,batch);
    queueMicrotask(()=>{groups.delete(key);void flush(target,batch);});
  }
  return new Promise<RunField>((resolve,reject)=>{
    batch.push({owner,api,path,signal,resolve,reject});
    signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
  });
}
