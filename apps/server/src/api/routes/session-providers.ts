import type {Hono} from 'hono';
import type {createSessionRuntime} from '../../platform/session-runtime/index.js';
import type {Bindings} from '../binding.js';
import {management,type Access} from '../access.js';
import type {Hub} from '../subscriptions.js';
import {json} from '../request.js';
import {ok} from '../response.js';
import {events} from '../stream.js';
import {z} from 'zod';
const S='/sessions/:id';
const request=z.strictObject({version:z.string().min(1),providerId:z.string().min(1),components:z.array(z.strictObject({id:z.string(),path:z.string()}))});
export function sessionRoutes(api:Hono,access:Access,server:Pick<ReturnType<typeof createSessionRuntime>,'getSessionRuntime'|'patch'>,
  hub:Hub,bindings:Bindings){
  api.get(S,async c=>ok(await server.getSessionRuntime(await access.check(c)).describe()));
  api.post(S+'/ui/prepare',async c=>{
    management(c);
    const sid=await access.check(c);
    const {enter}=z.strictObject({enter:z.boolean().optional()}).parse(await json(c));
    return ok(await server.getSessionRuntime(sid).prepare(c.req.raw.signal,enter));
  });
  api.patch(S,async c=>{
    management(c);
    return ok(server.patch(await access.check(c),await json(c)));
  });
  api.get(S+'/events',async c=>{
    const {sessionId}=server.getSessionRuntime(await access.check(c)).target;
    const allowTrace=!c.req.header('X-SR-Binding');
    return events(c.req.raw.signal,(send,end)=>hub.listen(sessionId,notice=>{
      if('provider' in notice)send('session.event',notice);
      else if(notice.control==='session.deleted')end();
      else if(allowTrace)send(notice.control,notice.data);
    }));
  });
  api.post(S+'/providers/components',async c=>{
    management(c);
    const sid=await access.check(c);
    const {providerId,components,version}=request.parse(await json(c));
    const runtime=server.getSessionRuntime(sid);
    const items=await runtime.components(providerId,components,c.req.raw.signal,version);
    return ok(items.map(row=>({...row,version,binding:bindings.issue(sid,providerId,row.id)})));
  });
}
