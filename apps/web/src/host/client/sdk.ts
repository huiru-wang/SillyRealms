import {methods,type Method,type Identity} from '@sillyrealms/contracts/frame';
import {segment,query,type Client} from '../transport/http.js';
import type {Receive} from '../transport/sse.js';
import {infer} from './agent.js';
export type Caller=Identity & {token?:string};
export function dispatch(client:Client,sid:string|null,caller:Caller,method:Method,value:unknown,signal:AbortSignal,progress:Receive,trace=false){
  const {ownerId,ownerKind,token}=caller;
  const opts={signal,...token&&{token}};
  const get=(path:string)=>client.call(path,'GET',undefined,opts);
  const post=(path:string,body:unknown)=>client.call(path,'POST',body,opts);
  const pathId=()=>ownerId.split('/').map(segment).join('/');
  const input=methods[method].parse(value);
  if(method.startsWith('plugin.')){
    if(ownerKind!=='plugin'||(sid&&!token))throw Error('PLUGIN_REQUIRED');
    return post('/plugins/'+pathId()+'/data/'+method.slice(7)+query({sessionId:sid}),input);
  }
  if(!sid&&ownerKind==='world'&&(method==='state.query'||method==='state.update'))
    return post('/worlds/'+segment(ownerId)+'/state/'+method.slice(6),input);
  if(!sid&&!method.startsWith('models.'))throw Error('SESSION_REQUIRED');
  const S=sid?'/sessions/'+segment(sid):'',threads=S+'/threads';
  const T=(id='main')=>threads+'/'+segment(id);
  const R=(t:string|undefined,id:string)=>T(t)+'/runs/'+segment(id);
  if((method.startsWith('runData.')||method.startsWith('media.')||method==='assets.write')&&!token)throw Error('BINDING_REQUIRED');
  switch(method){
    case 'agent.run':{
      const {threadId,...body}=methods[method].parse(value);
      return infer(client,T(threadId)+'/runs',body,{...opts,trace},progress);
    }
    case 'agent.execute':case 'agent.complete':return infer(client,'/agent/'+method.slice(6),{...input,sessionId:sid},{...opts,trace},progress);
    case 'threads.create':return post(threads,input);
    case 'threads.list':return get(threads+query(input));
    case 'threads.get':case 'threads.delete':return client.call(T(methods[method].parse(value).id),method==='threads.get'?'GET':'DELETE',undefined,opts);
    case 'runs.delete':return client.call(T(methods[method].parse(value).threadId)+'/runs/tail','DELETE',undefined,opts);
    case 'runs.query':{
      const {threadId,...q}=methods[method].parse(value);return get(T(threadId)+'/runs'+query(q));
    }
    case 'runs.get':case 'stop':{
      const {threadId,runId}=methods[method].parse(value),path=R(threadId,runId);
      return method==='stop'?post(path+'/stop',{}).then(()=>undefined):get(path);
    }
    case 'usage':return get(T(methods[method].parse(value).threadId)+'/usage');
    case 'runData.get':case 'runData.set':case 'runData.delete':{
      const {threadId,runId,...body}=methods[method].parse(value);
      return post(R(threadId,runId)+'/data/'+method.slice(8),body);
    }
    case 'state.query':case 'state.update':return post(S+'/world/state/'+method.slice(6),input);
    case 'models.list':return client.call<{items:{id:string;name:string;providerId:string;modelId:string;taskTags:string[]}[];hasMore:boolean;nextCursor:string|null}>(
      '/api-model-configs'+query(input),'GET',undefined,opts).then(({items,hasMore,nextCursor})=>({hasMore,nextCursor,
        items:items.map(({id,name,providerId,modelId,taskTags})=>({id,name,providerId,modelId,taskTags}))}));
    case 'models.describe':return get('/api-model-configs/'+segment(methods[method].parse(value).modelConfigId)+'/parameters?operation=tts');
    case 'media.image':case 'media.tts':return post('/capabilities/'+method.slice(6),input);
    case 'assets.write':{
      const {path,bytes}=methods[method].parse(value);
      const relative=path.replace(/^sr-asset:\/\//,'');
      if(!relative.startsWith('assets/'))throw Error('INVALID_ASSET_PATH');
      return post('/assets/'+ownerKind+'s/'+pathId()+'/'+relative.split('/').map(segment).join('/'),bytes);
    }
    default:throw Error('UNKNOWN_METHOD');
  }
}
