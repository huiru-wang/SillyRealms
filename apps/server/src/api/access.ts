import type {Context} from 'hono';
import {id} from './request.js';
export function management(c:Context){
  if(c.req.raw.headers.has('x-sr-binding'))throw Error('SESSION_FORBIDDEN');
}
export type Policy=(sessionId:string,request:Request)=>Promise<boolean>;
export function access(allowed?:Policy){
  async function check(c:Context,sid=id(c)){
    if(allowed&&!await allowed(sid,c.req.raw))throw Error('SESSION_FORBIDDEN');
    c.req.raw.signal.throwIfAborted();
    return sid;
  }
  async function scope(c:Context,ids:()=>readonly string[]){
    if(!allowed)return;
    const visible=new Set<string>();
    for(const key of ids())if(await allowed(key,c.req.raw))visible.add(key);
    return visible;
  }
  return {check,scope};
}
export type Access=ReturnType<typeof access>;
export function origin(raw:string){
  const value=new URL(raw);
  if(value.origin!==raw||!['http:','https:'].includes(value.protocol))throw Error('INVALID_ORIGIN');
  return raw;
}
