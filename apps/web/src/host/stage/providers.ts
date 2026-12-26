import type {StageUpdate,SourceFile} from '@sillyrealms/contracts/frame';
import type {Contribution} from '@sillyrealms/contracts/frame';
import type {Caller} from '../client/sdk.js';
import type {session} from '../client/session.js';

type Request=
  {id:string;path:string;providerId:string;version:string;instance:string;contribution?:Contribution|undefined};
type Lease=Request&{parent:string};
type API=ReturnType<typeof session>;
type Entry={pending:ReturnType<API['components']>;controller:AbortController;users:Set<string>};
export function resources(api:API,callers:Map<string,Caller>,cancel:(scope:string)=>void){
  const pool=new Map<string,Entry>(),leases=new Map<string,Lease>();
  let stage:StageUpdate;
  function key(r:Request){return JSON.stringify([r.providerId,r.id,r.path,r.version]);}
  function valid(r:Lease){
    const ui=stage.view.ui[r.providerId];
    if(ui?.version!==r.version||!ui.components.some(c=>c.id===r.id&&c.path===r.path))return false;
    const root=r.contribution;
    if(r.parent!=='platform')return !root&&callers.get(r.parent)?.providerId===r.providerId;
    if(!root||root.providerId!==r.providerId||root.version!==r.version)return false;
    const selected=stage.view.runtimeConfig.ui;
    const list=root.kind==='slot'?selected.components:selected.messageRules;
    if(!list.some(c=>c.providerId===root.providerId&&c.id===root.id&&c.enabled))return false;
    return root.kind==='slot'?ui.slots.some(c=>c.id===root.id&&c.component===r.id):
      ui.messageRules.some(c=>c.id===root.id&&c.replacement.type==='component'&&c.replacement.component===r.id);
  }
  function release(instance:string){
    const r=leases.get(instance);
    if(!r)return;
    callers.delete(instance);leases.delete(instance);cancel(instance);
    for(const child of leases.values())if(child.parent===instance)release(child.instance);
    const entry=pool.get(key(r))!;
    entry.users.delete(instance);
    if(!entry.users.size){pool.delete(key(r));entry.controller.abort();}
  }
  return {release,update(next:StageUpdate){
    stage=next;
    for(const r of leases.values())if(!valid(r))release(r.instance);
  },async load(input:Request,caller:Caller):Promise<SourceFile>{
    const r={...input,parent:caller.scope};
    const {providerId,id,path,version,instance}=r;
    if(!valid(r)||leases.has(instance))throw Error('INVALID_COMPONENT');
    let entry=pool.get(key(r));
    if(!entry){
      const controller=new AbortController();
      entry={controller,users:new Set(),pending:api.components(providerId,[{id,path}],version,controller.signal)};
      pool.set(key(r),entry);
    }
    leases.set(instance,r);entry.users.add(instance);
    try{
      const rows=await entry.pending,row=rows[0];
      if(leases.get(instance)!==r||!valid(r)||rows.length!==1||row?.id!==id||row.version!==version||row.path!==path||!Object.hasOwn(row.files,path))
        throw Error('STALE_COMPONENT');
      const {ownerId,ownerKind,token}=row.binding;
      const owner={ownerId,ownerKind,providerId,scope:instance};
      callers.set(instance,{...owner,token});
      return {...owner,id,path,files:row.files};
    }catch(e){if(leases.get(instance)===r)release(instance);throw e;}
  }};
}
