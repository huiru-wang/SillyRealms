import {styles} from '../../client/appearance.js';
import {client} from '../../client/request.js';
const catalog=styles(client);
export type ReadingStyleCatalog=Awaited<ReturnType<typeof catalog.reading>>;
export const listReadingStyles=catalog.reading;
const listeners=new Set<()=>void>();
const storage='sr:appearance';
function load():{id?:string;style?:string}{
  try{return JSON.parse(localStorage.getItem(storage)??'{}')??{};}catch{return {};}
}
export const selection=load();
export const selectedStyle=()=>selection.style||'default';
export function subscribeSelection(cb:()=>void){listeners.add(cb);return ()=>{listeners.delete(cb);};}
export function updateSelection(patch:Partial<typeof selection>){
  Object.assign(selection,patch);
  localStorage.setItem(storage,JSON.stringify(selection));
  listeners.forEach(cb=>cb());
}
export async function chooseReadingStyle(id:string){updateSelection({style:id==='default'?'':id});}
export async function importReadingStyle(file:File){
  const item=await catalog.install('markdown-styles',file) as {id:string};
  await chooseReadingStyle(item.id);
}
export async function deleteReadingStyle(id:string){
  await catalog.remove('markdown-styles',id);
  if(selection.style===id)await chooseReadingStyle('default');
}
export function refreshReadingStyle(data:ReadingStyleCatalog){
  if(selection.style&&!data.items.some(i=>i.id===selection.style))updateSelection({style:''});
}
