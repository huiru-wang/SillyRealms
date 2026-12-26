import {z} from 'zod';
import type {WorldStore} from '../store/index.js';
import {createLibrary} from '../library/index.js';
import {creation,notify,type Dependencies} from './create.js';
import {groupList} from './list.js';
import {checkReplacement} from './replacement.js';

const patch=z.strictObject({title:z.string().trim().min(1).nullable().optional(),fontSize:z.int().min(13).max(21).optional()})
  .refine(p=>p.title!==undefined||p.fontSize!==undefined);
export function createWorldSessions(store:WorldStore,root:string,d:Dependencies,fetcher?:Parameters<typeof createLibrary>[3]) {
  const {transaction,saves,worlds}=store;
  const {removeFiles,...library}=createLibrary(store,root,(id,next)=>checkReplacement(store,d,id,next),fetcher);
  function get(sessionId:string) {
    const worldId=saves.owner(sessionId);
    const {name:worldName,cover}=worlds.get(worldId);
    const {title,updatedAt}=d.sessions.get(sessionId);
    return {worldId,worldName,sessionId,title,cover,updatedAt};
  }
  function update(id:string,raw:z.input<typeof patch>){
    const {title,fontSize}=patch.parse(raw);
    const result=transaction(()=>{
      saves.owner(id);
      return d.sessions.update(id,()=>({...title!==undefined&&{title},...fontSize!==undefined&&{fontSize}}));
    });
    notify(d,'session.configuration.updated',{sessionId:id});
    return result;
  }
  function remove(sessionId:string){
    transaction(()=>{saves.owner(sessionId);d.sessions.remove(sessionId);});
    notify(d,'session.deleted',{sessionId});
  }
  async function removeWorld(id:string,request:{deleteSessions?:boolean;expectedSessionCount:number},authorized?:ReadonlySet<string>){
    const ids=transaction(()=>{
      const ids=saves.ids(id);
      if(request.expectedSessionCount!==ids.length||ids.length&&request.deleteSessions!==true)throw Error('WORLD_DELETE_CONFIRMATION');
      if(authorized&&ids.some(sid=>!authorized.has(sid))) throw Error('WORLD_DELETE_DENIED');
      for(const sid of ids)d.sessions.remove(sid);
      worlds.remove(id);
      return ids;
    });
    for(const sessionId of ids)notify(d,'session.deleted',{sessionId});
    try {await removeFiles(id);}catch{throw Error('WORLD_FILES_CLEANUP_FAILED');}
  }
  return {library:{...library,remove:removeWorld},saves:{worldNames:saves.worldNames,candidates:saves.candidates,owner:saves.owner,create:creation(store,d),get,update,remove,list:groupList(store,d.sessions)}};
}
export {createRunState} from './run-state.js';
