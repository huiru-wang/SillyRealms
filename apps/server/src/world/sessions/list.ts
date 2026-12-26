import {createHash} from 'node:crypto';
import {z} from 'zod';
import type {WorldStore} from '../store/index.js';
import type {Sessions} from '../../platform/sessions/index.js';

type Position={worldId:string;latest:number};
type Group={worldId:string;worldName:string;sessions:{sessionId:string;cover:string|null;title:string|null;updatedAt:number}[]};
const desc=(a:string,b:string)=>Buffer.compare(Buffer.from(b),Buffer.from(a));
const compare=(a:Position,b:Position)=>b.latest-a.latest||desc(a.worldId,b.worldId);
const query=z.strictObject({cursor:z.string().optional(),limit:z.int().min(1).max(200).default(50),worldId:z.string().min(1).optional()});
function batches<T,R>(rows:T[],size:number,fn:(page:T[])=>R[]){
  const all:R[]=[];
  for(let i=0;i<rows.length;i+=size) all.push(...fn(rows.slice(i,i+size)));
  return all;
}
export function groupList({saves,transaction}:WorldStore,sessions:Pick<Sessions,'activityPage'|'summaries'>,batch=256){
  if(!Number.isSafeInteger(batch)||batch<1) throw Error('INVALID_BATCH');
  return (raw:z.input<typeof query>={},allowed?:ReadonlySet<string>)=>transaction(()=>{
    const {limit,cursor,worldId}=query.parse(raw);
    const scope=createHash('sha256').update(JSON.stringify([worldId,allowed?[...allowed].sort():null])).digest('hex');
    const after=cursor===undefined?null:z.strictObject({scope:z.literal(scope),worldId:z.string(),latest:z.int()})
      .parse(JSON.parse(Buffer.from(cursor,'base64url').toString()));
    const visible=(id:string)=>!allowed||allowed.has(id);
    const selected:Position[]=[];
    const include=(p:Position)=>{if(!after||compare(p,after)>0)selected.push(p);};
    if(!worldId){
      const seen=new Set<string>();
      let before:{id:string;updatedAt:number}|undefined;
      let bucket:Position[]=[];
      const flush=()=>{bucket.sort(compare).forEach(include);bucket=[];};
      while(selected.length<=limit){
        const page=sessions.activityPage(before,batch);
        const byId=saves.owners(page.map(r=>r.id).filter(visible));
        for(const row of page){
          if(bucket.length&&bucket[0]!.latest!==row.updatedAt) flush();
          if(selected.length>limit) break;
          const owner=byId.get(row.id);
          if(owner&&!seen.has(owner)){seen.add(owner);bucket.push({worldId:owner,latest:row.updatedAt});}
        }
        if(page.length<batch){flush();break;}
        before=page.at(-1);
      }
    }
    const ids=worldId?[worldId]:selected.slice(0,limit).map(p=>p.worldId);
    const members=saves.members(ids).filter(r=>visible(r.sessionId));
    const info=new Map(members.map(r=>[r.sessionId,r]));
    const groups=new Map<string,Group>();
    for(const row of batches([...info.keys()],batch,sessions.summaries)){
      const m=info.get(row.id)!;
      if(!groups.has(m.worldId))groups.set(m.worldId,{worldId:m.worldId,worldName:m.name,sessions:[]});
      groups.get(m.worldId)!.sessions.push({sessionId:row.id,title:row.title,updatedAt:row.updatedAt,cover:m.cover});
    }
    for(const group of groups.values())group.sessions.sort((a,b)=>b.updatedAt-a.updatedAt||desc(a.sessionId,b.sessionId));
    if(worldId&&groups.has(worldId))include({worldId,latest:groups.get(worldId)!.sessions[0]!.updatedAt});
    const items=selected.slice(0,limit).map(p=>groups.get(p.worldId)!);
    const hasMore=selected.length>limit;
    const nextCursor=hasMore?Buffer.from(JSON.stringify({scope,...selected[limit-1]})).toString('base64url'):null;
    return {items,hasMore,nextCursor};
  });
}
