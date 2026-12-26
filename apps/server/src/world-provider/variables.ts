import type {WorldSnapshot} from '../world/read/index.js';
import type {base} from './materials.js';

export function project({data,user,state,openingId}:WorldSnapshot,language:string,{characters,lorebook}:ReturnType<typeof base>){
  const name=(s:string)=>s.replaceAll('{{user.name}}',()=>user.name);
  const fields=(scope:'global'|'session')=>(data.state?.[scope]??[]).map(({id,type,description,rules})=>({
    id,type,description:name(description),
    ...(rules&&{rules:Object.fromEntries(Object.entries(rules).map(([k,text])=>[k,name(text)]))}),
    ...(Object.hasOwn(state[scope],id)&&{value:state[scope][id]!}),
  }));
  return {system:{language},user:{id:user.id,name:user.name},openingId,characters,lorebook,
    resources:(data.resources??[]).map(({type,prompt,items})=>({type,...(prompt!==undefined&&{prompt}),
      items:items.map(({id,prompt})=>({id,prompt}))})),
    state:{global:fields('global'),session:fields('session')}};
}
