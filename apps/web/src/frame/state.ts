import type {Runtime,Live} from '@sillyrealms/sdk/runtime';
import type {Boot,StageUpdate,Method,Controls} from '@sillyrealms/contracts/frame';
import {readSessionEvent,readPlatformEvent,type PlatformEvent,type SessionEvent,type RunPage,type RunDeletion,type RunView} from '@sillyrealms/contracts/session-events';
import type {connect} from './channel.js';
import {commands} from './commands.js';
import {liveTextStart,reduce,removeRun} from './history.js';
import {submission} from './submission.js';

function bus<T=void>(){
  const listeners=new Set<(v:T)=>void>();
  return {subscribe(fn:(v:T)=>void){listeners.add(fn);return ()=>{listeners.delete(fn);};},
    emit(value:T){for(const fn of [...listeners])try{fn(value);}catch(e){console.error('LISTENER_FAILED',e);}}};
}
function immutable<T>(value:T):T{
  if(value&&typeof value==='object'&&!Object.isFrozen(value)){
    Object.freeze(value);for(const child of Object.values(value))immutable(child);
  }
  return value;
}
export type State=ReturnType<typeof state>;
export function state(boot:Boot,channel:ReturnType<typeof connect>){
  const live=bus(),ui=bus(),history=bus(),events=bus<SessionEvent>(),composer=bus(),errors=bus<string>();
  let draft=boot.kind==='session'?boot.draft:{text:'',revision:0};
  let prediction:{text:string}|undefined;
  const local=new Map<string,unknown>();
  const deleted=new Set<string>();
  const pending=new Map<string,Promise<void>>();
  const registry=commands(()=>composer.emit());
  let page:RunPage=boot.kind==='session'?boot.history:{items:[],hasMore:false,nextCursor:null,tipEntryId:null,activeRunId:null};
  let data:Live={view:null,status:'unknown',latestRunId:null};
  let surface=boot.kind==='session'?boot.stage:null;
  let online=true,waiting=false;
  let latest=page.items[0]?.id??null;
  const report=(e:unknown)=>{
    if((e as Error)?.name==='AbortError')return;
    console.error(e);errors.emit(e instanceof Error?e.message:String(e));
  };
  const sync=()=>{
    const view=surface?.view??null;
    data=immutable({view,status:!online||!view?'unknown':page.activeRunId||waiting?'generating':'idle',
      latestRunId:latest});
    live.emit();
  };
  function refresh(id:string){
    if(pending.has(id)||deleted.has(id))return;
    const buffered:PlatformEvent[]=[];
    const off=events.subscribe(e=>{if(e.provider==='platform'&&'runId' in e.data&&e.data.runId===id)buffered.push(e);});
    const task=channel.invoke<RunView>('platform','runs.get',{runId:id}).then(run=>{
      if(deleted.has(id))return;
      const existing=page.items.find(r=>r.id===id);
      if(existing?.finishedAt!=null&&run.finishedAt===null)return;
      page={...page,items:existing?page.items.map(r=>r===existing?run:r):[run,...page.items],
        activeRunId:run.finishedAt===null?id:page.activeRunId===id?null:page.activeRunId};
      for(const e of buffered)page=reduce(page,e,run.agentId,()=>{});
      latest=page.items[0]?.id??null;
      sync();history.emit();
    }).catch(e=>{if(!deleted.has(id))report(e);}).finally(()=>{pending.delete(id);off();});
    pending.set(id,task);
  }
  function removed(d:RunDeletion){
    if(d.threadId!=='main'||deleted.has(d.deletedRunId))return;
    deleted.add(d.deletedRunId);
    const before=page;
    page=removeRun(page,d);
    if(latest===d.deletedRunId)latest=d.latestRunId;
    if(page!==before){
      sync();history.emit();
      if(!page.items.length&&page.hasMore)void runtime.earlier().catch(report);
    }
  }
  function notify(raw:unknown){
    if(!surface)return;
    const e=immutable(readSessionEvent(raw,surface.view.sessionId));
    if(e.provider==='platform')applyPlatform(e,false);
    else events.emit(e);
  }
  function applyPlatform(e:PlatformEvent,request:boolean){
    if(!surface)return;
    if(e.event==='run.deleted'){
      removed(e.data);
      events.emit(e);
      return;
    }
    if('runId' in e.data&&deleted.has(e.data.runId))return;
    const before=page;page=reduce(page,e,surface.view.runtimeConfig.agentId,refresh);
    if(before!==page){
      if(page.activeRunId!==before.activeRunId||page.items[0]?.id!==before.items[0]?.id){
        latest=page.items[0]?.id??null;
        sync();
      }
      history.emit();
    }
    if(!request)events.emit(e);
  }
  const runtime:Runtime={
    async invoke<T>(scope:string,method:Method,input:unknown,options?:Controls<AbortSignal>):Promise<T>{
      const result=await channel.invoke<T>(scope,method,input,options);
      if(method==='runs.delete')removed(result as RunDeletion);
      return result;
    },
    api:boot.api,locale:boot.locale,read:()=>data,watch:live.subscribe,subscribe:events.subscribe,
    register:registry.register,report,uiWatch:ui.subscribe,
    getUI(source,key,initial){
      const id=JSON.stringify([source,key]);
      if(!local.has(id))local.set(id,initial);
      return local.get(id);
    },
    setUI(source,key,value){local.set(JSON.stringify([source,key]),value);ui.emit();},
    draft:()=>draft,edit(text){
      draft={text,revision:draft.revision+1};channel.send({type:'draft',...draft});composer.emit();
    },
    offer(text){
      const entry={text};prediction=entry;composer.emit();
      return ()=>{if(prediction===entry){prediction=undefined;composer.emit();}};
    },
    liveTextStart,history:()=>page,historyWatch:history.subscribe,
    async earlier(){
      if(!page.nextCursor)return;
      const more=await channel.invoke<RunPage>('platform','runs.query',{cursor:page.nextCursor});
      const known=new Set(page.items.map(r=>r.id));
      page={...page,items:[...page.items,...more.items.filter(r=>!known.has(r.id)&&!deleted.has(r.id))],nextCursor:more.nextCursor,hasMore:more.hasMore};
      history.emit();
    },
  };
  const submit=submission(runtime,boot.kind==='session'?boot.recoveries??[]:[],()=>{
    const next=submit.read().waiting;
    if(waiting!==next){waiting=next;sync();}
    composer.emit();
  },(name,value)=>{
    if(surface)applyPlatform(immutable(readPlatformEvent(name,value,surface.view.sessionId)),true);
  });
  sync();
  return {runtime,submit,notify,anchor:(rect:{x:number;y:number;width:number;height:number}|null)=>channel.send({type:'composer.anchor',rect}),changes:composer.subscribe,commands:registry.read,prediction:()=>prediction?.text,
    error:errors.subscribe,disconnect(){online=false;sync();},update(stage:StageUpdate){
      for(const key of local.keys()){
        const [source]=JSON.parse(key);
        if(surface?.view.ui[source]?.version!==stage.view.ui[source]?.version)local.delete(key);
      }
      surface=stage;sync();
    }};
}
