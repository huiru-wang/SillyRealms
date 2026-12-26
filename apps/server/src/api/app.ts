import {Hono} from 'hono';
import type {Deployment} from '@sillyrealms/contracts/deployment';
import {ok,reject} from './response.js';
import {origin} from './access.js';
export function app(web:string,stage:string){
  if(origin(web)===origin(stage))throw Error('INVALID_ORIGIN');
  const server=new Hono({strict:false});
  server.onError(error=>reject(error));
  server.notFound(()=>reject(Error('NOT_FOUND')));
  server.use('*',async(c,next)=>{
    const client=c.req.header('origin');
    const resource=c.req.path.startsWith('/api/v1/assets/')&&['HEAD','GET'].includes(c.req.method);
    if(client&&client!==web&&!(resource&&client===stage))return reject(Error('ORIGIN_DENIED'));
    if(c.req.method!=='OPTIONS')await next();
    if(client){
      c.header('Access-Control-Allow-Origin',client);
      c.header('Vary','Origin');
      c.header('Access-Control-Allow-Headers','Content-Type, Accept, X-SR-Binding, X-SR-Trace, Range');
      c.header('Access-Control-Allow-Methods','GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS');
    }
    c.header('X-Content-Type-Options','nosniff');
    if(!resource)c.header('Cache-Control','no-store');
    if(c.req.method==='OPTIONS')return c.body(null,204);
  });
  server.get('/health',()=>ok({ok:true}));
  const deployment:Deployment={stageOrigin:stage,stageEntry:'/frame.html',debug:false};
  server.get('/api/v1/deployment',()=>ok(deployment));
  const api=new Hono({strict:false});
  return {api,build:()=>server.route('/api/v1',api)};
}
