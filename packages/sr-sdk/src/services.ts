import type {PluginDataAPI} from '@sillyrealms/contracts/plugin';
import type {Method} from '@sillyrealms/contracts/frame';
import {eventFilter} from '@sillyrealms/contracts/session-events';
import type {AgentProgress} from '@sillyrealms/contracts/stream';
import type {AgentControls,RunControls,SRAgent,SessionView,SRModels,SRCapabilities,StateAPI} from './types.js';
import type {Runtime,Owner} from './runtime.js';

export function services(runtime:Runtime,{scope,signal}:Owner){
  function invoke<T>(method:Method,input:unknown,options?:{signal?:AbortSignal},progress?:(event:string,data:unknown)=>void){
    const local=options?.signal?AbortSignal.any([signal,options.signal]):signal;
    return runtime.invoke<T>(scope,method,input,{signal:local,...progress&&{progress}});
  }
  function observe<Id extends string|null>(controls?:AgentControls<Id>){
    return (event:string,data:unknown)=>{
      try {
        if(event==='accepted')(controls as RunControls|undefined)?.onAccepted?.((data as {runId:string}).runId);
        else controls?.onEvent?.({event,data} as AgentProgress<Id>);
      }catch(e){runtime.report(e);}
    };
  }
  const params=(req:object,opts?:{timeoutMs?:number})=>({...req,...opts?.timeoutMs!==undefined&&{timeoutMs:opts.timeoutMs}});
  const agent:SRAgent={
    run:(req,opts)=>invoke('agent.run',params(req,opts),opts,observe(opts)),
    execute:(req,opts)=>invoke('agent.execute',params(req,opts),opts,observe(opts)),
    complete:(req,opts)=>invoke('agent.complete',params(req,opts),opts,observe(opts)),
  };
  const pluginData:PluginDataAPI={get:a=>invoke('plugin.get',a),set:a=>invoke('plugin.set',a),delete:a=>invoke('plugin.delete',a),list:a=>invoke('plugin.list',a)};
  const state:StateAPI={query:(target,paths,opts)=>invoke('state.query',{target,...paths&&{paths}},opts),
    update:(target,updates)=>invoke('state.update',{target,updates})};
  const models:SRModels={
    list:({signal:request,...q}={})=>invoke('models.list',q,request?{signal:request}:{}),
    describe:({signal:request,...q})=>invoke('models.describe',q,request?{signal:request}:{}),
  };
  const capabilities:SRCapabilities={
    generateImages:(req,opts)=>invoke('media.image',params(req,opts),opts),tts:(req,opts)=>invoke('media.tts',params(req,opts),opts),
  };
  const api:Omit<SessionView,'sessionId'|'runtimeConfig'|'effectiveAgentId'|'status'|'latestRunId'>={
    threads:{create:(t,o)=>invoke('threads.create',t,o),get:(id,o)=>invoke('threads.get',{id},o),
      list:(q={},o)=>invoke('threads.list',q,o),delete:(id,o)=>invoke('threads.delete',{id},o)},
    runs:{delete:(target,o)=>invoke('runs.delete',target,o),query:(q={},o)=>invoke('runs.query',q,o),get:(runId,o)=>invoke('runs.get',{runId,...o?.threadId!==undefined&&{threadId:o.threadId}},o)},
    runData:{get:(k,o)=>invoke('runData.get',k,o),set:(k,o)=>invoke('runData.set',k,o),delete:(k,o)=>invoke('runData.delete',k,o)},
    events:{subscribe(input:unknown,callback?:unknown){
      const single=typeof input==='function';
      const listener=single?input:callback;
      if(typeof listener!=='function'||single&&callback!==undefined)throw Error('INVALID_LISTENER');
      const filter=eventFilter.parse(single?{}:Array.isArray(input)?{provider:'platform',events:input}:input);
      const names=filter.events&&new Set(filter.events);
      if(signal.aborted)return ()=>{};
      const off=runtime.subscribe(e=>{
        if(filter.provider!==undefined&&filter.provider!==e.provider)return;
        if(!names||names.has(e.event))listener(e);
      });
      signal.addEventListener('abort',off,{once:true});
      return ()=>{signal.removeEventListener('abort',off);off();};
    }},
    state,usage:(t={},o)=>invoke('usage',t,o),stop:(t,o)=>invoke('stop',t,o),
    async setDraft(text){
      if(signal.aborted)return {ok:false,reason:'session_closed'};
      if(typeof text!=='string')throw Error('INVALID_DRAFT');
      if(text.length>100000)return {ok:false,reason:'draft_too_long'};
      runtime.edit(text);return {ok:true};
    },
    offerComposerPrediction(text){
      if(signal.aborted)return ()=>{};
      const off=runtime.offer(text);
      signal.addEventListener('abort',off,{once:true});
      return ()=>{signal.removeEventListener('abort',off);off();};
    },
  };
  function session():SessionView{
    const {view,status,latestRunId}=runtime.read();
    if(!view)throw Error('SESSION_REQUIRED');
    return Object.freeze({...api,sessionId:view.sessionId,runtimeConfig:view.runtimeConfig,
      effectiveAgentId:view.effectiveAgentId,status,latestRunId});
  }
  return {agent,models,capabilities,session,state,plugin:{pluginData},assets:{
    async write(path:string,file:Blob){
      const result=await invoke<{uri:string}>('assets.write',{path,bytes:await file.arrayBuffer()});
      return result.uri;
    },
  }};
}
