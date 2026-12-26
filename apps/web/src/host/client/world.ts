import {segment,type Client} from './index.js';
export type Group={worldId:string;worldName:string;sessions:{sessionId:string;title:string|null;updatedAt:number;cover:string|null}[]};
export function world(client:Client){
  const call=client.call;
  return {
    start:(worldId:string,userCharacterId:string,openingId:string,title:string)=>call<{sessionId:string}>('/world-sessions','POST',
      {worldId,userCharacterId,openingId,...title.trim()&&{title}}),
    rename:(id:string,title:string)=>call('/world-sessions/'+segment(id),'PATCH',{title}),
    delete:(id:string)=>call('/world-sessions/'+segment(id),'DELETE'),
  };
}
export function asset(api:string,id:string,uri?:string|null){
  if(uri?.startsWith('sr-asset://assets/'))return api+'/assets/worlds/'+segment(id)+'/'+uri.slice(11).split('/').map(segment).join('/');
  return uri&&/^https?:/.test(uri)?uri:undefined;
}
