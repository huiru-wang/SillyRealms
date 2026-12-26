import {session,save} from './android.js';
import {authHeader,webOrigin} from '@sillyrealms/contracts/native';
export class ServerError extends Error {}
export type RequestOptions={signal?:AbortSignal;keepalive?:boolean;token?:string;trace?:boolean};
export function segment(id:string){
  if(!id||id==='.'||id==='..')throw Error('INVALID_ID');
  return encodeURIComponent(id);
}
export const query=(obj:object)=>{
  const p=new URLSearchParams();
  for(const [k,v] of Object.entries(obj))if(v!=null)p.set(k,String(v));
  return p.size?'?'+p.toString():'';
};
export function http(api:string){
  const base=new URL(api,location.origin);
  async function request(path:string,method='GET',body?:unknown,options:RequestOptions={},stream=false){
    const url=new URL(base.pathname+path,base.origin);
    if(!url.href.startsWith(base.href+'/'))throw Error('INVALID_PATH');
    const headers=new Headers({Accept:stream?'text/event-stream':'application/json'});
    if(session&&url.origin===webOrigin)headers.set(authHeader,await session);
    if(options.trace)headers.set('X-SR-Trace','1');
    if(options.token)headers.set('X-SR-Binding',options.token);
    const raw=body instanceof FormData||body instanceof Blob||body instanceof ArrayBuffer;
    if(body!==undefined&&!raw)headers.set('Content-Type','application/json');
    return fetch(url,{method,headers,redirect:'error',...options.keepalive&&{keepalive:true},...options.signal&&{signal:options.signal},
      ...body!==undefined&&{body:raw?body:JSON.stringify(body)}});
  }
  async function call<T>(path:string,method='GET',data?:unknown,opts?:RequestOptions):Promise<T>{
    const response=await request(path,method,data,opts);
    const envelope=await response.json();
    if(!response.ok||!envelope.success){
      if(envelope.success===false&&envelope.errorCode)throw new ServerError(envelope.errorCode);
      throw Error(response.statusText);
    }
    return envelope.data;
  }
  return {api:base.href,request,call,save:base.origin===webOrigin?save:()=>undefined};
}
export type Client=ReturnType<typeof http>;
