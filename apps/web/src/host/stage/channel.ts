import {outgoing,methods,type Boot,type FrameReply,type Draft,type Feedback,type StageUpdate} from '@sillyrealms/contracts/frame';
import {session} from '../client/session.js';
import {resources} from './providers.js';
import type {Deployment} from '@sillyrealms/contracts/deployment';
import type {drafts} from './draft.js';
import {ServerError,type Client} from '../transport/http.js';
import {listenForFrame} from '../transport/channel.js';
import {dispatch,type Caller} from '../client/sdk.js';
import {startDictation} from './dictation.js';

function voice(bind:(stop:()=>void)=>void,locale:string,signal:AbortSignal,progress:(event:string,data:unknown)=>void){
  return new Promise<void>((resolve,reject)=>{
    const recording=startDictation(locale,e=>{
      if(e.phase==='end'||e.phase==='cancelled')resolve();
      else if(e.phase==='error')reject(Error(e.code));
      else progress('voice',e);
    });
    bind(recording.stop);
    signal.addEventListener('abort',()=>{recording.cancel();reject(signal.reason);},{once:true});
  });
}
export function mount(frame:HTMLIFrameElement,deployment:Deployment,client:Client,life:AbortController,callbacks:{
  observing?:()=>boolean;escape?:()=>void;resize?:(height:number)=>void;connected?:()=>void;anchor?:(r:{x:number;y:number;width:number;height:number}|null)=>void;
  recovery?:Pick<ReturnType<typeof drafts>,'save'|'clear'>;
  fail:(e:Error)=>void;draft?:(d:Draft)=>void;feedback?:(event:Feedback)=>void;
}){
  const {signal}=life;
  const {stageOrigin,stageEntry}=deployment;
  const url=new URL(stageEntry,stageOrigin);
  if(url.origin!==stageOrigin||url.origin===location.origin||stageEntry!=='/frame.html'||!/^https?:$/.test(url.protocol))
    throw Error('INVALID_FRAME_ORIGIN');
  url.hash=crypto.randomUUID();url.searchParams.set('host',location.origin);
  let port:MessagePort|undefined,sid:string|null=null;
  const callers=new Map<string,Caller>();
  let pool:ReturnType<typeof resources>|undefined;
  const scopes=new Map<string,string>();
  const active=new Map<string,AbortController>();
  let stopVoice:(()=>void)|undefined;
  const queue:FrameReply[]=[];
  function send(msg:FrameReply){
    if(signal.aborted)return;
    if(port)port.postMessage(msg);else queue.push(msg);
  }
  function fail(){if(!signal.aborted){life.abort();callbacks.fail(Error('FRAME_CLOSED'));}}
  const timeout=setTimeout(fail,15000);
  signal.addEventListener('abort',()=>{
    clearTimeout(timeout);queue.length=0;
    for(const task of active.values())task.abort();
    callers.clear();
  },{once:true});
  const load=listenForFrame({url,mismatch:()=>{callbacks.fail(Error('FRAME_PROTOCOL'));life.abort();},source:()=>frame.contentWindow,signal,onNavigate:fail,onConnect:p=>{
    clearTimeout(timeout);port=p;
    p.onmessage=async e=>{
      const parsed=outgoing.safeParse(e.data);
      if(!parsed.success||signal.aborted)return;
      const msg=parsed.data;
      if(msg.type==='content.height')return callbacks.resize?.(msg.height);
      if(msg.type==='frame-leaving')return fail();
      if(msg.type==='connected')return callbacks.connected?.();
      if(msg.type==='stage.escape')return callbacks.escape?.();
      if(msg.type==='composer.anchor')return callbacks.anchor?.(msg.rect);
      if(msg.type==='draft')return callbacks.draft?.(msg);
      if(msg.type!=='call'&&msg.type!=='abort')return callbacks.feedback?.(msg);
      if(msg.type==='abort')return active.get(msg.id)?.abort();
      if(msg.type!=='call'||active.has(msg.id))return;
      const {scope,method,id,input}=msg;
      const task=new AbortController();active.set(id,task);scopes.set(id,scope);
      const progress=(event:string,data:unknown)=>{if(!task.signal.aborted)send({type:'progress',id,event,data});};
      try{
        const caller=callers.get(scope);
        if(!caller)throw Error('INVALID_CALLER');
        if(method==='component.load'||method==='component.release'){
          if(!pool||method==='component.release'&&scope!=='platform')throw Error('INVALID_CALLER');
          const data=method==='component.load'?await pool.load(methods[method].parse(input),caller):pool.release(methods[method].parse(input).instance);
          if(!task.signal.aborted)send({type:'success',id,data});
          return;
        }
        if(method==='recovery.save'||method==='recovery.clear'){
          if(scope!=='platform'||!sid||!callbacks.recovery)throw Error('INVALID_CALLER');
          if(method==='recovery.save')callbacks.recovery.save(methods[method].parse(input));
          else callbacks.recovery.clear(methods[method].parse(input));
          send({type:'success',id,data:null});
          return;
        }
        const data=method==='voice.stop'&&scope==='platform'?stopVoice?.():
          method==='voice'&&scope==='platform'?await voice(stop=>{stopVoice=stop;},methods.voice.parse(input).locale,task.signal,progress)
            .finally(()=>{stopVoice=undefined;}):
          await dispatch(client,sid,caller,method,input,task.signal,progress,callbacks.observing?.());
        if(!task.signal.aborted)send({type:'success',id,data});
      }catch(e){
        const uncertain=(method==='agent.run'||method==='runs.delete')&&!(e instanceof ServerError);
        if(!task.signal.aborted)send({type:'failure',id,message:(e as Error).message||'CALL_FAILED',uncertain});
      }
      finally{scopes.delete(id);active.delete(id);task.abort();}
    };
    for(const msg of queue.splice(0))p.postMessage(msg);
  }});
  frame.addEventListener('load',()=>load(frame),{signal});
  frame.src=url.href;
  function bind(items:Caller[]){
    for(const item of items)callers.set(item.scope,item);
    if(sid)callers.set('platform',{providerId:'platform',ownerKind:'platform',ownerId:'',scope:'platform'});
  }
  return {send,init(data:Boot,items:Caller[]){
    if(data.kind==='session'){
      sid=data.stage.view.sessionId;
      pool=resources(session(client,sid,signal),callers,scope=>{
        for(const [id,owner] of scopes)if(owner===scope)active.get(id)?.abort();
      });
      pool.update(data.stage);
    }
    bind(items);send({type:'init',data});
  },replace(data:StageUpdate){
    pool?.update(data);send({type:'stage',data});
  }};
}
