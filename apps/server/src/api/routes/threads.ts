import type {Hono,Context} from 'hono';
import {z} from 'zod';
import type {createSessionRuntime} from '../../platform/session-runtime/index.js';
import type {Threads} from '../../platform/threads/index.js';
import type {Bindings} from '../binding.js';
import type {Access} from '../access.js';
import {id,json,page} from '../request.js';
import {ok} from '../response.js';

const base='/sessions/:id/threads',T=base+'/:threadId',R=T+'/runs/:runId';
const creation=z.strictObject({id:z.string().min(1)});
const key=z.strictObject({key:z.string().min(1)});
const version=key.extend({version:z.int().nonnegative().optional()});
export function threadRoutes(api:Hono,access:Access,platform:Pick<ReturnType<typeof createSessionRuntime>,'createThread'|'removeThread'|'deleteTail'>,
  threads:Pick<Threads,'list'|'tip'|'showRun'|'showPage'|'displayUsage'|'runData'>,bindings:Bindings){
  const ref=async(c:Context)=>({sessionId:await access.check(c),threadId:id(c,'threadId')});
  api.post(base,async c=>{
    const session=await access.check(c);
    const thread=creation.parse(await json(c));
    platform.createThread(session,thread.id);
    return ok(thread,201);
  });
  api.get(base,async c=>{
    const result=threads.list(await access.check(c),page(c));
    return ok({items:result.items.map(({id})=>({id})),nextCursor:result.cursor??null});
  });
  api.get(T,async c=>{const t=await ref(c);threads.tip(t);return ok({id:t.threadId});});
  api.delete(T,async c=>{const t=await ref(c);platform.removeThread(t.sessionId,t.threadId);return ok({deleted:true});});
  api.delete(T+'/runs/tail',async c=>{
    const t=await ref(c);
    if(c.req.header('X-SR-Binding')!==undefined)bindings.read(c,t.sessionId);
    if(new URL(c.req.url).search||c.req.raw.body&&(await c.req.arrayBuffer()).byteLength)throw Error('INVALID_REQUEST');
    return ok(platform.deleteTail(t.sessionId,t.threadId));
  });
  api.get(T+'/runs',async c=>ok(threads.showPage(await ref(c),page(c))));
  api.get(R,async c=>ok(threads.showRun(await ref(c),id(c,'runId'))));
  api.get(T+'/usage',async c=>ok(threads.displayUsage(await ref(c))));
  for(const op of ['get','set','delete']){
    api.post(R+'/data/'+op,async c=>{
      const t=await ref(c);
      const {ownerKind,ownerId}=bindings.read(c,t.sessionId);
      const rows=threads.runData(t,id(c,'runId'),ownerKind+'/'+ownerId);
      const input=await json(c);
      if(op==='get')return ok(rows.get(key.parse(input).key));
      if(op==='delete'){const a=version.parse(input);return ok({deleted:rows.delete(a.key,a.version)});}
      const a=version.extend({value:z.json()}).parse(input);
      return ok(rows.set(a.key,a.value,a.version));
    });
  }
}
