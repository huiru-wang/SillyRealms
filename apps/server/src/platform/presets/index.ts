import {randomUUID} from 'node:crypto';
import type {Storage} from '../../infra/sqlite/connection.js';
import {parsePreset,project,required,type Preset,type CatalogEntry} from './definition.js';
import {store,type Position} from './store.js';
export {schema} from './store.js';
export {parsePreset,type CatalogInfo,type CatalogEntry,type Preset} from './definition.js';

export type PresetImpact={revision:number|null;referenceCount:number};
interface Catalog {
  standard:Preset;
  referenceCount(id:string):number;
  defaultId():string;
  extensions():readonly CatalogEntry[];
  builtin(id:string):boolean;
  displayOrder(a:string,b:string):number;
}
type Choices={id?:string;cursor?:string;limit?:number};
type Version={expectedRevision:number;expectedReferenceCount?:number};

export function createPresets(db:Storage,catalog:Catalog) {
  const saved=store(db);
  const standard=parsePreset(catalog.standard);
  if(standard.id!=='narrative') throw Error('INVALID_STANDARD');
  function system(def:Preset){
    if(Object.keys(def.plugins).some(catalog.builtin))throw Error('BUILTIN_PRESET_READONLY');
    return def;
  }
  function requireAvailable(id:string) {
    if(!saved.has(id)) throw Error('PRESET_MISSING');
    return id;
  }
  function impact(id:string,owner:string):PresetImpact{
    const row=saved.get(id);
    if(row&&row.source!==owner)throw Error('PLUGIN_PRESET_CONFLICT');
    return {revision:row?.revision??null,referenceCount:catalog.referenceCount(id)};
  }
  function lookup(id:string) {
    const row=saved.get(id);
    if(!row) throw Error('PRESET_MISSING');
    return {source:row.source,revision:row.revision,updatedAt:row.updated_at,
      definition:parsePreset({...JSON.parse(row.document),id})};
  }
  function resolve(id:string,report?:(changes:object[])=>void) {
    return project(lookup(id).definition,catalog.extensions(),report);
  }
  function details(id:string) {
    const item=lookup(id),definition=item.definition;
    const isDefault=catalog.defaultId()===id,referenceCount=catalog.referenceCount(id),restorable=id===standard.id;
    const requiredProviders=required(definition.plugins,catalog.extensions());
    return {...item,definition,requiredProviders,referenceCount,isDefault,editable:true,restorable,
      deletable:!isDefault&&!restorable&&!referenceCount};
  }
  function options({limit=50,cursor,id}:Choices={}) {
    if(!Number.isSafeInteger(limit)||limit<1) throw Error('INVALID_PAGE');
    const after:Position|undefined=cursor?JSON.parse(Buffer.from(cursor,'base64url').toString()):undefined;
    if(after && (!Number.isSafeInteger(after.updatedAt)||typeof after.id!=='string')) throw Error('INVALID_CURSOR');
    const rows=saved.list(limit+1,after,id);
    const entries=catalog.extensions();
    const items=rows.slice(0,limit).map(({plugins,...item})=>({...item,requiredProviders:required(plugins,entries)}));
    const last=items.at(-1);
    const hasMore=rows.length>limit;
    return {items:structuredClone(items),hasMore,nextCursor:hasMore && last?
      Buffer.from(JSON.stringify({id:last.id,updatedAt:last.updatedAt})).toString('base64url'):null};
  }
  function create(def:Omit<Preset,'id'>) {
    const definition=parsePreset({...def,id:randomUUID()});
    saved.insert(definition,'user');
    return details(definition.id);
  }
  function edit(id:string,check:Version,operation:'delete'|'reset'|'update',draft?:Preset) {
    return db.transaction(()=>{
      const current=details(id);
      if(current.revision!==check.expectedRevision) throw Error('REVISION_CONFLICT');
      if((check.expectedReferenceCount!==undefined||operation==='reset'||operation==='update'&&current.referenceCount>1)
        && current.referenceCount!==check.expectedReferenceCount) throw Error('REFERENCE_CONFLICT');
      if(operation==='delete'&&!current.deletable) throw Error('PRESET_IN_USE');
      if(operation==='reset'&&(!current.restorable || Object.keys(check).some(k=>!['expectedRevision','expectedReferenceCount'].includes(k))))
        throw Error('INVALID_RESET');
      if(operation==='update'&&draft?.id!==id) throw Error('PRESET_ID_MISMATCH');
      const next=operation==='reset'?standard:draft && parsePreset(draft);
      saved.change(id,current.revision,next&&current.source==='system'?system(next):next);
      return operation==='delete'?null:details(id);
    });
  }
  return {
    ensure(other:Preset[]=[]){
      if(!saved.has(standard.id))db.transaction(()=>{
        for(const def of [standard,...other])saved.insert(system(def),'system');
      });
    },
    initialId:(defaultAgentId:string)=>defaultAgentId,requireAvailable,
    resolve,options,details,create,
    extensions:()=>({providers:structuredClone([...catalog.extensions()].sort((a,b)=>catalog.displayOrder(a.id,b.id)))}),
    exportDefinition:(id:string)=>details(id).definition,
    copy(id:string,draft?:Preset){const current=lookup(id);return create(draft??current.definition);},
    update:(id:string,definition:Preset,check:Version)=>edit(id,check,'update',definition)!,
    reset:(id:string,check:Required<Version>)=>edit(id,check,'reset')!,
    remove:(id:string,check:Version)=>edit(id,check,'delete'),
    impact,
    install(def:Preset,source:string,expected?:PresetImpact){
      if(expected){
        const now=impact(def.id,source);
        if(now.revision!==expected.revision||now.referenceCount!==expected.referenceCount)throw Error('PLUGIN_PRESET_CONFLICT');
      }
      saved.install(parsePreset(def),source);
    },
  };
}
