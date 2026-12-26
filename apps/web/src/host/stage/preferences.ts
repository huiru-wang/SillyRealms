import {layout,type SidebarLayout} from '@sillyrealms/contracts/frame';
const key='sr.session.sidebars',storyAfterKey='sr.session.storyAfter',ttl=90*86400000;
type Row<T>={session:string;time:number;value:T};
function validChoice(value:unknown){
  if(value==='')return true;
  if(typeof value!=='string')return false;
  try{
    const pair=JSON.parse(value);
    return Array.isArray(pair)&&pair.length===2&&pair.every(s=>typeof s==='string'&&s&&s.trim()===s);
  }catch{return false;}
}
function rows<T>(storageKey:string,valid:(value:T)=>boolean):Row<T>[]{
  let parsed:unknown;
  try{parsed=JSON.parse(localStorage.getItem(storageKey)??'[]');}catch{return [];}
  return Array.isArray(parsed)?parsed.filter(r=>typeof r?.session==='string'&&Number.isFinite(r.time)&&
    r.time<=Date.now()&&r.time>Date.now()-ttl&&valid(r.value)).slice(0,256):[];
}
function layouts(){
  return rows<SidebarLayout>(key,value=>layout.safeParse(value).success&&validChoice(value.selected));
}
const storyAsideKey='sr.session.storyRunAside';
function selections(storageKey:string){
  return rows<string>(storageKey,value=>value!==''&&validChoice(value));
}
export function readStoryAfter(session:string){
  return selections(storyAfterKey).find(r=>r.session===session)?.value??'';
}
export function readStoryRunAside(session:string){
  return selections(storyAsideKey).find(r=>r.session===session)?.value??'';
}
export function saveStoryAfter(session:string,value:string){
  saveSelection(storyAfterKey,session,value);
}
export function saveStoryRunAside(session:string,value:string){
  saveSelection(storyAsideKey,session,value);
}
function saveSelection(storageKey:string,session:string,value:string){
  const keep=selections(storageKey).filter(r=>r.session!==session);
  keep.unshift({session,time:Date.now(),value});
  localStorage.setItem(storageKey,JSON.stringify(keep.slice(0,256)));
}
export function readLayouts(session:string){
  return layouts().filter(r=>r.session===session).map(r=>r.value);
}
export function saveLayout(session:string,value:SidebarLayout){
  const keep=layouts().filter(r=>r.session!==session||r.value.narrow!==value.narrow||r.value.side!==value.side);
  keep.unshift({session,time:Date.now(),value});
  localStorage.setItem(key,JSON.stringify(keep.slice(0,256)));
}
