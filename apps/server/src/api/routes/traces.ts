import type {Hono,Context} from 'hono';
import {z} from 'zod';
import type {Trace} from '../../platform/trace/index.js';
import type {Access} from '../access.js';
import {id,query} from '../request.js';
import {ok} from '../response.js';

const base='/sessions/:id/traces',detail=base+'/:executionId',node=detail+'/nodes/:nodeId';
const cursor=z.coerce.number().int().nonnegative().default(0);
const paging={cursor,limit:z.coerce.number().int().min(1).max(200).default(30)};
export function traceRoutes(api:Hono,access:Access,trace:Trace,requireSession:(sid:string)=>unknown){
  async function session(c:Context){
    if(c.req.header('X-SR-Binding'))throw Error('TRACE_FORBIDDEN');
    const sid=await access.check(c);
    requireSession(sid);
    return sid;
  }
  api.get(base+'/sources',async c=>{
    const sid=await session(c);
    return ok(trace.read().sources(sid));
  });
  api.get(base,async c=>{
    const sid=await session(c);
    const p=z.strictObject({...paging,source:z.string().min(1).optional(),since:z.coerce.number().int().nonnegative().optional()}).parse(query(c));
    return ok(trace.read().list(sid,p.source,p.cursor,p.limit,p.since));
  });
  api.get(detail,async c=>{
    const sid=await session(c);
    const p=z.strictObject(paging).parse(query(c));
    return ok(trace.read().timeline(sid,id(c,'executionId'),p.cursor,p.limit));
  });
  api.get(node,async c=>{
    const sid=await session(c);
    return ok(trace.read().detail(sid,id(c,'executionId'),id(c,'nodeId')));
  });
  api.get(node+'/payload',async c=>{
    const sid=await session(c);
    const p=z.strictObject({part:z.string().min(1),cursor}).parse(query(c));
    return ok(trace.read().payload(sid,id(c,'executionId'),id(c,'nodeId'),p.part,p.cursor));
  });
}
