import {z} from 'zod';
import type {Target,Prepared} from '@sillyrealms/contracts/session';
import type {ComponentDeclaration,UIContribution,ComponentSource} from '@sillyrealms/contracts/stage';
import {snapshot,type Registry} from './hooks.js';

import {path,component,uiSchema} from '@sillyrealms/contracts/stage';
function unique(rows:readonly {id:string}[]) {
  const ids=new Set(rows.map(r=>r.id));
  if(ids.size!==rows.length) throw Error('DUPLICATE_UI_ID');
  return ids;
}
export async function collectUI(reg:Registry,target:Target,signal:AbortSignal,displayOrder?:(a:string,b:string)=>number) {
  signal.throwIfAborted();
  const uiErrors:Prepared['uiErrors']=[];
  const sources=reg.sources().filter(s=>s.readUI);
  if(displayOrder)sources.sort((a,b)=>displayOrder(a.id,b.id));
  const entries=await Promise.all(sources.map(async source=>{
    const providerId=source.id;
    try {
      const result=await source.readUI!(target,signal);
      if(!result)return;
      const ui=uiSchema.parse(result.ui) as UIContribution;
      if(result.styleFailed)uiErrors.push({providerId,kind:'style',code:'STAGE_STYLE_FAILED'});
      return [providerId,ui] as const;
    }catch{
      signal.throwIfAborted();
      uiErrors.push({providerId,kind:'source',code:'UI_SOURCE_FAILED'});
    }
  }));
  signal.throwIfAborted();
  return {ui:Object.fromEntries(entries.filter(e=>e!==undefined)),uiErrors};
}
export async function components(reg:Registry,target:Target,providerId:string,requested:readonly ComponentDeclaration[],signal:AbortSignal,version?:string){
  signal.throwIfAborted();
  const declarations=unique(z.array(component).parse(requested));
  const source=reg.lookup(providerId)?.source;
  if(!source?.components) throw Error('SOURCE_MISSING');
  function verifyVersion(){
    if(source!==reg.lookup(providerId)?.source||version!==undefined&&version!==source?.resourceVersion?.(target))throw Error('STALE_COMPONENT');
  }
  verifyVersion();
  const sources=await source.components(target,snapshot(requested),signal);
  signal.throwIfAborted();
  verifyVersion();
  if(unique(sources).size!==declarations.size) throw Error('COMPONENT_MISSING');
  const output:ComponentSource[]=[];
  for(const row of sources) {
    if(!requested.some(c=>c.id===row.id&&c.path===row.path)||!Object.hasOwn(row.files,row.path)) throw Error('COMPONENT_MISMATCH');
    z.record(path,z.string()).parse(row.files);
    output.push({id:row.id,path:row.path,files:row.files});
  }
  return snapshot(output);
}
