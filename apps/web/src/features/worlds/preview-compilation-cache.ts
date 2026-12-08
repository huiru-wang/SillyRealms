import type {ComponentSource} from '../../../../../packages/sr-ui-compiler/src/modules.js';

type CompiledPreview={code:Record<string,string>;errors:Record<string,string>};

/** Application-wide compiled code only; the detail page separately owns its bounded iframe pool. */
export function createPreviewCompiler<T extends CompiledPreview>(compile:(sources:ComponentSource[],entries?:readonly string[])=>Promise<T>) {
  const cache=new Map<string,{source:string;result:Promise<T>}>();
  return (worldId:string,sources:ComponentSource[],entries?:readonly string[]):Promise<T>=>{
    // Snapshot before compilation awaits; source changes invalidate even reused arrays.
    const snapshot=sources.map(({id,component})=>({id,component})),source=JSON.stringify(snapshot);
    const key=JSON.stringify([worldId,entries]);
    const existing=cache.get(key);
    if(existing?.source===source){cache.delete(key);cache.set(key,existing);return existing.result;}
    const result=Promise.resolve().then(()=>compile(snapshot,entries));
    const entry={source,result};
    cache.delete(key);cache.set(key,entry);
    // Bound retention across navigation. Reloading the app clears this memory cache.
    if(cache.size>4)cache.delete(cache.keys().next().value!);
    const forget=()=>{if(cache.get(key)===entry)cache.delete(key);};
    void result.then(value=>{if(Object.keys(value.errors).length)forget();},forget);
    return result;
  };
}
