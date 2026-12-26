import {validatePackagePath} from '../../infra/files/package-path.js';
import {z} from 'zod';
import type {WorldStore} from '../store/index.js';
import {createFiles} from '../content/index.js';
import {installer,type Check} from './install.js';
import {download,type Download} from './download.js';
import {versions} from './versions.js';
export {ImportConfirmation} from './install.js';

const label=z.string().trim().min(1);
const change=z.strictObject({expectedRevision:z.int().positive(),name:label.optional(),tags:z.array(label).optional(),coverMosaicEnabled:z.boolean().optional()})
  .refine(v=>Object.keys(v).length>1);
const where=z.strictObject({limit:z.int().min(1).max(200).default(50),q:z.string().optional(),tags:z.array(label).default([]),cursor:z.string().optional()});
const position=z.strictObject({createdAt:z.int(),id:label});
export function createLibrary(store:WorldStore,root:string,check:Check,fetcher:Download=download){
  const files=createFiles(root),install=installer(store,files,check);
  const {worlds,tags,transaction}=store;
  const labels=()=>tags.list();
  function page(input:z.input<typeof where>={}){
    const {q,tags,limit,cursor}=where.parse(input);
    const before=cursor?position.parse(JSON.parse(Buffer.from(cursor,'base64url').toString())):undefined;
    const items=worlds.page({q,tags:[...new Set(tags)],limit:limit+1,before});
    const hasMore=items.length>limit;
    if(hasMore)items.pop();
    const last=items.at(-1);
    return {items,hasMore,nextCursor:hasMore&&last?Buffer.from(JSON.stringify({id:last.id,createdAt:last.createdAt})).toString('base64url'):null};
  }
  function patch(id:string,input:z.input<typeof change>){
    const update=change.parse(input);
    return transaction(()=>worlds.patch(id,update.expectedRevision,update.name??worlds.get(id).name,update.coverMosaicEnabled,update.tags));
  }
  return {page,patch,get:worlds.get,details:(id:string)=>({...worlds.get(id),...worlds.content(id).data}),
    tags:{list:labels,move:(names:string[])=>transaction(()=>tags.move(z.array(label).parse(names))),
      rename:(name:string,next:string)=>transaction(()=>tags.change(label.parse(name),label.parse(next))),
      remove:(name:string)=>transaction(()=>tags.change(label.parse(name)))},
    import:install.import,author:install.author,builtin:install.builtin,versions:versions(store,files,install,fetcher),
    original(id:string){worlds.get(id);return files.original(id);},
    async asset(id:string,path:string){worlds.get(id);return files.resolve(id,validatePackagePath(path,'assets'));},
    export(id:string){
      const card=worlds.content(id);
      if(worlds.get(id).updateSourceId)delete card.data.publication.update_url;
      return files.export(id,card);
    },
    removeFiles:files.remove};
}
