import type {Hono} from 'hono';
import type {createRunState} from '../../world/sessions/index.js';
import type {createState} from '../../world/state/index.js';
import type {Bindings} from '../binding.js';
import type {Access} from '../access.js';
import {id,json} from '../request.js';
import {ok} from '../response.js';

export function stateRoutes(api:Hono,access:Access,state:ReturnType<typeof createState>,run:ReturnType<typeof createRunState>,bindings:Bindings){
  api.post('/worlds/:id/state/query',async c=>ok(state.query({worldId:id(c)},await json(c))));
  api.post('/worlds/:id/state/update',async c=>ok(state.update({worldId:id(c)},await json(c))));
  for(const op of ['query','update'] as const){
    api.post('/sessions/:id/world/state/'+op,async c=>{
      const id=await access.check(c);
      const input=await json<{target?:{scope?:unknown}}>(c);
      if(input.target?.scope!=='run')return ok(state[op](id,input));
      if(c.req.header('X-SR-Binding')!==undefined)bindings.read(c,id);
      return ok(run[op](id,input));
    });
  }
}
