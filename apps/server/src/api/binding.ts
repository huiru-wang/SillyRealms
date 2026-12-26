import {randomBytes,createHmac} from 'node:crypto';
import type {Context} from 'hono';

export type Owner={ownerKind:'world'|'plugin';ownerId:string;instance?:string};
export type Binding=Owner & {sessionId:string;componentId:string};
export function bindings(resolve:(sid:string,provider:string)=>Owner){
  const secret=randomBytes(32);
  const tag=(value:string)=>createHmac('sha256',secret).update(value).digest('base64url');
  return {issue(sessionId:string,provider:string,componentId:string){
    const owner=resolve(sessionId,provider);
    const payload=Buffer.from(JSON.stringify({...owner,provider,sessionId,componentId})).toString('base64url');
    return {ownerKind:owner.ownerKind,ownerId:owner.ownerId,token:payload+'.'+tag(payload)};
  },read(c:Context,sid?:string):Binding{
    const [raw,signature,...extra]=(c.req.header('x-sr-binding')??'').split('.');
    if(!raw||extra.length||tag(raw)!==signature)throw Error('INVALID_BINDING');
    const {provider,sessionId,componentId,ownerId,instance}=JSON.parse(Buffer.from(raw,'base64url').toString());
    if(sid!==undefined&&sessionId!==sid)throw Error('INVALID_BINDING');
    const current=resolve(sessionId,provider);
    if(current.ownerId!==ownerId||current.instance!==instance)throw Error('STALE_BINDING');
    return {...current,sessionId,componentId};
  }};
}
export type Bindings=ReturnType<typeof bindings>;
