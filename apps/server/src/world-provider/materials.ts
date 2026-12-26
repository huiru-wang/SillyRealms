import type {WorldSnapshot} from '../world/read/index.js';
import type {Body} from '../platform/agent/provider.js';

type Data=WorldSnapshot['data'];
type Load=Data['characters'][number]['load'];
export type Material={id:string;name:string;kind:'character'|'lorebook';prompt:string;load:Load};
export const key=(m:Material)=>m.kind+':'+m.id;
export const format=(m:Material,body:string)=>'【'+(m.kind==='character'?'角色':'世界书')+' · '+m.name+'】\n'+body;
const order=(a:{load?:Load},b:{load?:Load})=>(a.load?.order??0)-(b.load?.order??0);
const always=(x:{load?:Load})=>(x.load?.mode??'always')==='always';
const lore=(data:Data)=>(data.lorebook?.entries??[]).filter(e=>e.enabled!==false);
export function candidates(data:Data,mode:'on_demand'|'on_mention'){
  const entries:Material[]=[];
  for(const e of lore(data)) if(e.load?.mode===mode)
    entries.push({id:e.id,kind:'lorebook',name:e.title||e.id,load:e.load,prompt:e.prompt});
  if(mode==='on_mention'){
    for(const c of data.characters) if(c.load?.mode===mode)
      entries.push({id:c.id,kind:'character',name:c.name,load:c.load,prompt:c.prompt??''});
  }
  return entries.sort((a,b)=>a.kind===b.kind?order(a,b):a.kind==='lorebook'?-1:1);
}
export function base(data:Data,need={includeVariables:true,includeContext:true}){
  const matched=need.includeContext?candidates(data,'on_mention'):[];
  const bodies:Body[]=matched.map(e=>({key:key(e),prompt:e.prompt}));
  const characters=(need.includeVariables?data.characters:[]).filter(always).sort(order).map(({id,name,avatar,prompt},i)=>{
    bodies.push({key:'character:'+id,prompt:prompt??'',path:['characters',i,'prompt']});
    return {id,name,...(avatar!==undefined&&{avatar})};
  });
  const entries=(need.includeVariables?lore(data):[]).filter(always).sort(order).map(({id,title,prompt},i)=>{
    bodies.push({key:'lorebook:'+id,prompt,path:['lorebook','entries',i,'prompt']});
    return {id,...(title!==undefined&&{title})};
  });
  return {bodies,matched,characters,lorebook:{entries}};
}
