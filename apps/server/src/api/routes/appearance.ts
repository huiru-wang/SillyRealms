import type {Hono} from 'hono';
import {buffer} from 'node:stream/consumers';
import type {appearance} from '../../platform/appearance/index.js';
import {id,upload} from '../request.js';
import {ok} from '../response.js';
export function appearanceRoutes(api:Hono,service:Omit<ReturnType<typeof appearance>,'initialize'>){
  api.get('/themes',()=>ok(service.list()));
  api.post('/themes/import',async c=>{
    const {bytes,name}=await upload(c);
    return ok({...await service.importTheme(name,await buffer(bytes)),...service.list()},201);
  });
  api.delete('/themes/:id',c=>ok(service.remove(id(c))));
  api.get('/markdown-styles',()=>ok(service.markdown.list()));
  api.get('/markdown-styles/:id',c=>ok(service.markdown.read(id(c))));
  api.post('/markdown-styles/import',async c=>{
    const {bytes,name}=await upload(c);
    return ok(service.markdown.import(name,await buffer(bytes)),201);
  });
  api.delete('/markdown-styles/:id',c=>ok(service.markdown.remove(id(c))));
}
