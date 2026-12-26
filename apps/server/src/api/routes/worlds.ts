import type {Hono} from 'hono';
import {z} from 'zod';
import type {createWorldSessions} from '../../world/sessions/index.js';
import type {WorldRead} from '../../world/read/index.js';
import {fileResponse} from '../../infra/files/response.js';
import {id,json,query,upload} from '../request.js';
import type {Access} from '../access.js';
import {ok} from '../response.js';

type World=ReturnType<typeof createWorldSessions>;
function filters(values:Record<string,string>){
  return {...values,...values.limit&&{limit:Number(values.limit)}};
}
export function saveRoutes(api:Hono,access:Access,saves:World['saves']){
  const S='/world-sessions';
  api.get(S,async c=>{
    const q=query(c);
    const scope=await access.scope(c,()=>saves.candidates(q.worldId));
    return ok(saves.list(filters(q),scope));
  });
  api.post(S,async c=>ok(saves.create(await json(c)),201));
  api.get(S+'/:id',async c=>ok(saves.get(await access.check(c))));
  api.patch(S+'/:id',async c=>ok(saves.update(await access.check(c),await json(c))));
  api.delete(S+'/:id',async c=>{saves.remove(await access.check(c));return ok({deleted:true});});
}
export function worldRoutes(api:Hono,access:Access,world:Omit<World['library'],'author'|'builtin'|'asset'>,candidates:World['saves']['candidates'],
  components:WorldRead['components']){
  const W='/worlds',one=W+'/:id';
  api.get(W,c=>ok(world.page({...filters(query(c)),tags:c.req.queries('tags')??[]})));
  api.get(W+'/tags',()=>ok({items:world.tags.list()}));
  api.post(W+'/tags/move',async c=>ok(world.tags.move((await json<{names:string[]}>(c)).names)));
  api.post(W+'/tags/rename',async c=>{const {name,next}=await json<{name:string;next:string}>(c);return ok(world.tags.rename(name,next));});
  api.post(W+'/tags/delete',async c=>ok(world.tags.remove((await json<{name:string}>(c)).name)));
  api.post(W+'/import',async c=>{
    const {name,bytes}=await upload(c);
    const choice=c.req.query('decision');
    try{
      return ok(await world.import({format:/\.json$/i.test(name)?'json':'zip',bytes},choice?JSON.parse(choice):undefined,c.req.raw.signal),201);
    }catch(e){
      if(e instanceof Error&&e.message==='WORLD_IMPORT_CONFIRMATION'&&'conflict' in e)return ok({conflict:e.conflict});
      throw e;
    }
  });
  api.get(one,c=>ok(world.details(id(c))));
  api.patch(one,async c=>ok(world.patch(id(c),await json(c))));
  api.delete(one,async c=>{
    const wid=id(c);
    await world.remove(wid,await json(c),await access.scope(c,()=>candidates(wid)));
    return ok({deleted:true});
  });
  api.get(one+'/session-count',async c=>{
    const wid=id(c);
    const allowed=await access.scope(c,()=>candidates(wid));
    return ok({count:allowed?.size??world.get(wid).sessionCount});
  });
  async function attachment(req:Request,wid:string,path:string,dispose?:()=>Promise<void>){
    const name=world.get(wid).name+(path.endsWith('.json')?'.json':'.zip');
    const file=await fileResponse(req,path,dispose);
    file.headers.set('Content-Disposition',"attachment; filename*=UTF-8''"+encodeURIComponent(name));
    return file;
  }
  api.get(one+'/original',async c=>attachment(c.req.raw,id(c),(await world.original(id(c))).path));
  api.get(one+'/export',async c=>{
    const {path,dispose}=await world.export(id(c));
    return attachment(c.req.raw,id(c),path,dispose);
  });
  api.get(one+'/ui/component-sources',async c=>ok(await components(id(c),z.array(z.string()).parse(c.req.queries('id')))));
  api.get(one+'/versions',c=>ok(world.versions.get(id(c))));
  api.post(one+'/versions/refresh',async c=>ok(await world.versions.refresh(id(c),c.req.raw.signal)));
  api.post(one+'/apply-version',async c=>ok(await world.versions.apply(id(c),await json(c),c.req.raw.signal)));
}
