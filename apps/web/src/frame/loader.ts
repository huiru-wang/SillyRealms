import * as React from 'react';
import * as Client from 'react-dom/client';
import * as JSX from 'react/jsx-runtime';
import * as SDK from '@sillyrealms/sdk';
import {compiler} from '@sillyrealms/ui-compiler/compiler';
import type {SourceFile} from '@sillyrealms/contracts/frame';
import type {ComponentDeclaration} from '@sillyrealms/contracts/stage';

type Module={exports:Record<string,unknown>};
type Factory=(module:Module,exports:Module['exports'],require:(name:string)=>unknown,react:typeof React)=>void;
const externals:Record<string,unknown>={react:React,'react-dom/client':Client,'react/jsx-runtime':JSX,'@sillyrealms/sdk':SDK};
async function factory(source:string){
  const id=crypto.randomUUID();
  const script=document.createElement('script');
  const code='globalThis["'+id+'"]=function(module,exports,require,React){\n'+source+'\n}';
  script.src=URL.createObjectURL(new Blob([code],{type:'text/javascript'}));
  try{
    await new Promise<void>((resolve,reject)=>{
      script.onload=()=>resolve();script.onerror=()=>reject(Error('MODULE_LOAD_FAILED'));
      document.head.append(script);
    });
    const fn=Reflect.get(globalThis,id);
    if(typeof fn!=='function')throw Error('MODULE_LOAD_FAILED');
    return fn as Factory;
  }finally{
    Reflect.deleteProperty(globalThis,id);URL.revokeObjectURL(script.src);script.remove();
  }
}
function run(fn:Factory,resolve:(name:string)=>unknown){
  const module:Module={exports:{}};
  fn(module,module.exports,name=>Object.hasOwn(externals,name)?externals[name]:resolve(name),React);
  return module.exports;
}
export type Loaded={source:SourceFile;component:React.ComponentType<Record<string,unknown>>};
export function loader(){
  const cache=new Map<string,Promise<Loaded>>();
  const build=compiler();
  async function load(source:SourceFile,catalog:readonly ComponentDeclaration[],signal?:AbortSignal){
    const {code,bundle,npm}=await build.prepare(source,source.ownerKind,catalog);
    signal?.throwIfAborted();
    const dependency=bundle?await factory(bundle):null;
    signal?.throwIfAborted();
    const libraries=dependency?run(dependency,()=>{throw Error('UNKNOWN_PACKAGE');}).default:null;
    const functions=new Map(await Promise.all([...code].map(async([id,text])=>[id,await factory(text)] as const)));
    const modules=new Map<string,Module['exports']>();
    function evaluate(id:string):Module['exports']{
      const cached=modules.get(id);
      if(cached)return cached;
      const fn=functions.get(id);
      if(!fn)throw Error('UNKNOWN_COMPONENT '+id);
      const result=run(fn,spec=>{
        if(spec.startsWith('./'))return evaluate(spec.slice(2));
        if(npm.has(spec)&&libraries instanceof Map&&libraries.has(spec))return libraries.get(spec);
        throw Error('UNKNOWN_DEPENDENCY '+spec);
      });
      modules.set(id,result);
      return result;
    }
    signal?.throwIfAborted();
    const component=evaluate(source.id).default;
    if(!component)throw Error('COMPONENT_MISSING');
    return {source,component:component as Loaded['component']};
  }
  return {load,clear:build.clear,batch:async(files:SourceFile[],catalog:(provider:string)=>readonly ComponentDeclaration[])=>{
    for(const id of cache.keys())if(!files.some(f=>f.scope===id))cache.delete(id);
    const tasks=files.map(file=>{
      if(!cache.has(file.scope))cache.set(file.scope,load(file,catalog(file.providerId)));
      return cache.get(file.scope)!;
    });
    const entries=await Promise.allSettled(tasks);
    const loaded=new Map<string,Loaded>();
    for(const entry of entries)if(entry.status==='fulfilled'){
      const {providerId,id}=entry.value.source;
      loaded.set(JSON.stringify([providerId,id]),entry.value);
    }else console.error('COMPONENT_ERROR',entry.reason);
    build.clear();
    return (provider:string,id:string)=>loaded.get(JSON.stringify([provider,id]));
  }};
}
