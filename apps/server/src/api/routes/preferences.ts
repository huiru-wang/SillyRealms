import {management,type Access} from '../access.js';
import type {Hono,Context} from 'hono';
import {z} from 'zod';
import type {createModels,Query} from '../../platform/models/index.js';
import type {createSettings} from '../../platform/settings/index.js';
import type {createPresets} from '../../platform/presets/index.js';
import {ok} from '../response.js';
import {id,json,query,pageFields} from '../request.js';

function modelsQuery(c:Context):Query {
  const {identity,limit,cursor,offset}=z.strictObject({...pageFields,
    identity:z.literal('1').optional(),offset:z.coerce.number().int().nonnegative().optional()}).parse(query(c));
  if(cursor&&(!/^\d+$/.test(cursor)||offset!==undefined))throw Error('INVALID_CURSOR');
  return {offset:cursor?Number(cursor):offset??0,...limit&&{limit},identity:!!identity};
}
export function modelRoutes(api:Hono,models:Omit<ReturnType<typeof createModels>,'operations'|'bindText'>,
  access:Access,worldNames:(sessionIds:string[])=>Map<string,string>){
  const base='/api-model-configs';
  api.get('/providers/models',()=>ok({items:models.catalog()}));
  for(const options of [true,false]){
    api.get(base+(options?'/options/text':''),async c=>{
      const q=modelsQuery(c),result=options?models.options(q):await models.list(q);
      return ok({...result,nextCursor:result.hasMore?String((q.offset??0)+result.items.length):null});
    });
  }
  api.get(base+'/:id',async c=>ok(await models.details(id(c))));
  api.get(base+'/:id/selection',c=>ok(models.selection(id(c))));
  api.post(base,async c=>ok(await models.create(await json(c)),201));
  api.patch(base+'/:id',async c=>ok(await models.patch(id(c),await json(c))));
  api.get(base+'/:id/references',async c=>{
    management(c);
    const preview=models.references(id(c));
    const ids=preview.sessions.map(row=>row.sessionId);
    const allowed=await access.scope(c,()=>ids);
    if(allowed&&ids.some(sid=>!allowed.has(sid)))throw Error('MODEL_DELETE_DENIED');
    const names=worldNames(ids);
    return ok({...preview,sessions:preview.sessions.map(row=>({...row,worldName:names.get(row.sessionId)??null}))});
  });
  api.delete(base+'/:id',async c=>{
    management(c);
    const key=id(c);
    if(!c.req.header('content-type')){
      if((await c.req.arrayBuffer()).byteLength)throw Error('INVALID_CONTENT_TYPE');
      return ok(await models.remove(key));
    }
    const {expectedRevision}=z.strictObject({expectedRevision:z.string().regex(/^[a-f0-9]{64}$/)}).parse(await json(c));
    const allowed=await access.scope(c,()=>models.references(key).sessions.map(row=>row.sessionId));
    return ok(await models.remove(key,expectedRevision,allowed));
  });
  api.post(base+'/:id/test',async c=>ok(await models.test(id(c),c.req.raw.signal)));
}
type Presets=ReturnType<typeof createPresets>;
export function presetRoutes(api:Hono,presets:Pick<Presets,'options'|'details'|'extensions'|'create'|'update'|'copy'|'reset'|'remove'>){
  const base='/agent-definitions',item=base+'/items/:id';
  for(const path of [base,base+'/options'])api.get(path,c=>{
    const {cursor,limit,id}=z.strictObject({...pageFields,id:z.string().min(1).optional()}).parse(query(c));
    return ok(presets.options({...cursor&&{cursor},...limit&&{limit},...id&&{id}}));
  });
  api.get(base+'/extensions',()=>ok(presets.extensions()));
  api.get(item,c=>ok(presets.details(id(c))));
  type Definition=Parameters<Presets['update']>[1];
  api.post(base,async c=>ok(presets.create((await json<{definition:Definition}>(c)).definition),201));
  api.post(item+'/copy',async c=>ok(presets.copy(id(c),(await json<{definition?:Definition}>(c)).definition),201));
  api.post(item+'/reset',async c=>ok(presets.reset(id(c),await json(c))));
  api.delete(item,async c=>ok(presets.remove(id(c),await json(c))));
  api.put(item,async c=>{
    const {definition,...check}=await json<{definition:Definition}&Parameters<Presets['update']>[2]>(c);
    return ok(presets.update(id(c),definition,check));
  });
}
export function settingsRoutes(api:Hono,settings:Pick<ReturnType<typeof createSettings>,'get'|'patch'>){
  api.get('/app-settings',()=>ok(settings.get()));
  api.patch('/app-settings',async c=>{management(c);return ok(settings.patch(await json(c)));});
}
