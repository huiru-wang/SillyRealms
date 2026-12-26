import type {Recovery} from '@sillyrealms/contracts/frame';
import type {RunView} from '@sillyrealms/contracts/session-events';
import type {Runtime} from '@sillyrealms/sdk/runtime';

type Pending=Recovery & {uncertain:boolean};
type Snapshot={busy:boolean;waiting:boolean;recoveries:Pending[]};
type Stage=Pick<Runtime,'invoke'|'read'|'edit'|'draft'|'report'>;
const uncertain=(e:unknown)=>e instanceof Error&&(e.name==='AbortError'||('uncertain' in e&&e.uncertain));

// Owned by the frame, so removing the old turn cannot cancel its replacement.
export function submission(r:Stage,initial:Recovery[],changed:()=>void,progress:(event:string,data:unknown)=>void){
  let state:Snapshot={busy:false,waiting:false,recoveries:initial.map(v=>({...v,uncertain:true}))};
  function update(patch:Partial<Snapshot>){
    state={...state,...patch};
    changed();
  }
  function remember(item:Recovery,unknown:boolean){
    update({recoveries:[...state.recoveries,{...item,uncertain:unknown}]});
  }
  async function clear(item:Recovery,revision?:number){
    try{
      await r.invoke('platform','recovery.clear',{id:item.id,...revision!==undefined&&{revision}});
      update({recoveries:state.recoveries.filter(v=>v.id!==item.id)});
    }catch{
      r.report(Error('stage:turn.clearFailed'));
    }
  }
  function restore(item:Recovery){
    if(r.draft().text)return false;
    r.edit(item.text.startsWith('/')?'/'+item.text:item.text);
    void clear(item,r.draft().revision);
    return true;
  }
  async function exclusive(work:()=>Promise<void>){
    if(state.busy)return;
    update({busy:true});
    try{await work();}catch(e){r.report(e);}
    finally{update({busy:false,waiting:false});}
  }
  async function run(input:string,onAccepted:()=>void,threadId?:string){
    await r.invoke('platform','agent.run',{input,...threadId&&{threadId}},{progress(event,data){
      if(event==='accepted')onAccepted();
      else if(event==='run.delta'||event==='run.tool'||event==='run.usage')progress(event,data);
    }});
  }
  function regenerate(turn:RunView){
    const input=turn.messages.find(m=>m.role==='user')?.content;
    const current=()=>r.read().status==='idle'&&r.read().latestRunId===turn.id;
    if(!input||turn.finishedAt===null||!current())return;
    return exclusive(async()=>{
      const item={id:crypto.randomUUID(),text:input};
      try{await r.invoke('platform','recovery.save',item);}
      catch{throw Error('stage:turn.backupFailed');}
      if(!current())return clear(item);
      let deleted=false,accepted=false;
      try{
        await r.invoke('platform','runs.delete',{threadId:turn.threadId});
        deleted=true;
        update({waiting:true});
        await run(input,()=>{
          accepted=true;
          update({waiting:false});
          void clear(item);
        },turn.threadId);
      }catch(e){
        if(accepted)throw e;
        if(uncertain(e)){
          remember(item,true);
          return;
        }
        if(!deleted){
          await clear(item);
          throw Error('stage:turn.deleteFailed');
        }
        if(!restore(item))remember(item,false);
        throw e;
      }
    });
  }
  return {read:()=>state,exclusive,run,regenerate,restore,clear};
}
