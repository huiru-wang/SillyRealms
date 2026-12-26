import type {Hono} from 'hono';
import type {media} from '../../platform/media/index.js';
import type {Assets} from '../../infra/files/assets.js';
import {parseAssetRequestPath} from '../../infra/files/package-path.js';
import {fileResponse} from '../../infra/files/response.js';
import type {Bindings} from '../binding.js';
import type {Access} from '../access.js';
import {id,json} from '../request.js';
import {ok} from '../response.js';

function resource(path:string){
  try{return parseAssetRequestPath(path);}catch{throw Error('INVALID_ASSET_PATH');}
}
export function mediaRoutes(api:Hono,access:Access,bindings:Bindings,service:ReturnType<typeof media>,assets:Pick<Assets,'open'|'write'>){
  api.get('/api-model-configs/:id/parameters',c=>{
    if(c.req.query('operation')!=='tts')throw Error('INVALID_OPERATION');
    return ok(service.describe(id(c)));
  });
  for(const op of ['tts','image'] as const)api.post('/capabilities/'+op,async c=>{
    const caller=bindings.read(c);
    await access.check(c,caller.sessionId);
    return ok(await service.invoke(op,caller,await json(c),c.req.raw.signal,()=>bindings.read(c)));
  });
  api.get('/assets/*',async c=>{
    const v=resource(new URL(c.req.url).pathname);
    const file=await assets.open({ownerId:v.id,ownerKind:v.type==='plugins'?'plugin':'world'},v.path);
    return fileResponse(c.req.raw,file.path);
  });
  api.post('/assets/*',async c=>{
    const caller=bindings.read(c);
    await access.check(c,caller.sessionId);
    const v=resource(new URL(c.req.url).pathname);
    if(v.id!==caller.ownerId||v.type!==caller.ownerKind+'s'||!c.req.raw.body)throw Error('INVALID_BINDING');
    const result=await assets.write(caller,v.path,c.req.raw.body,c.req.raw.signal,()=>bindings.read(c));
    return ok(result,result.created?201:200);
  });
}
