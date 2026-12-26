import type {Context} from 'hono';
import {Readable} from 'node:stream';
import {z} from 'zod';

export function id(c:Context,name='id'){
  const value=c.req.param(name);
  if(!value||value.trim()!==value)throw Error('INVALID_REQUEST');
  return value;
}
export const query=(c:Context)=>Object.fromEntries(new URL(c.req.url).searchParams);
export const pageFields={cursor:z.string().min(1).optional(),limit:z.coerce.number().int().positive().optional()};
export function page(c:Context){
  const {cursor,limit}=z.strictObject(pageFields).parse(query(c));
  return {...cursor&&{cursor},...limit&&{limit}};
}
function limited(c:Context,max?:number){
  const request=c.req.raw;
  if(!max||!request.body)return request;
  if(Number(request.headers.get('content-length'))>max)throw Error('PLUGIN_SIZE_LIMIT');
  let size=0;
  const body=request.body.pipeThrough(new TransformStream<Uint8Array,Uint8Array>({
    transform(chunk,controller){
      size+=chunk.length;
      if(size>max)throw Error('PLUGIN_SIZE_LIMIT');
      controller.enqueue(chunk);
    },
  }));
  return new Response(body,{headers:request.headers});
}
export async function json<T>(c:Context,max?:number):Promise<T>{
  if(!/^application\/json(?:;|$)/i.test(c.req.header('content-type')??''))throw Error('INVALID_CONTENT_TYPE');
  const data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await limited(c,max).arrayBuffer()));
  if(!data||typeof data!=='object'||Array.isArray(data))throw Error('INVALID_REQUEST');
  return data;
}
export async function upload(c:Context,max?:number) {
  const request=limited(c,max);
  const type=c.req.header('content-type')?.split(';')[0];
  const signal=c.req.raw.signal;
  if(type==='multipart/form-data'){
    const form=await request.formData().catch(error=>{
      if(error instanceof Error&&error.message==='PLUGIN_SIZE_LIMIT')throw error;
      throw Error('INVALID_REQUEST');
    });
    const part=form.get('file');
    if(!part||typeof part==='string'||form.getAll('file').length!==1)throw Error('INVALID_REQUEST');
    return {name:part.name,bytes:Readable.fromWeb(part.stream(),{signal})};
  }
  const body=request.body;
  if(!body||!type||!['application/zip','application/json','application/octet-stream','text/css'].includes(type))
    throw Error('INVALID_CONTENT_TYPE');
  return {name:type==='application/json'?'upload.json':'upload.zip',bytes:Readable.fromWeb(body,{signal})};
}
