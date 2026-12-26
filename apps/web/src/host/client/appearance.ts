import type {Theme,Locale} from '@sillyrealms/contracts/frame';
import {segment,type Client} from './index.js';
export type Palette=Theme&{name:string;names:Partial<Record<Locale,string>>;builtin:boolean};
export const styles=(c:Client)=>({
  themes:()=>c.call<{items:Palette[]}>('/themes'),
  reading:()=>c.call<{items:{id:string;name:string}[];invalid:{file:string;reason:string}[]}>('/markdown-styles'),
  install:(kind:string,file:File)=>{
    const form=new FormData();form.set('file',file);
    return c.call('/'+kind+'/import','POST',form);
  },
  remove:(kind:string,id:string)=>c.call('/'+kind+'/'+segment(id),'DELETE'),
});
