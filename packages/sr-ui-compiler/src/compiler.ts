import {initialize,transform} from 'esbuild-wasm';
import {pluginComponents,moduleGraph,isStageImport,worldNpmAsset} from './allowed.js';
type Item={flat?:boolean;id:string;path:string;files:Readonly<Record<string,string>>};
let init:Promise<void>|undefined;
export function compiler(){
  const cache=new Map<string,Promise<string>>();
  function compile(source:string){
    let value=cache.get(source);
    if(value)return value;
    init??=initialize({wasmURL:'/esbuild.wasm',worker:true});
    value=init.then(async()=>(await transform(source,{loader:'tsx',format:'cjs',jsx:'automatic',target:'es2022'})).code);
    if(cache.size>=128)cache.delete(cache.keys().next().value!);
    cache.set(source,value);
    void value.catch(()=>{if(cache.get(source)===value)cache.delete(source);});
    return value;
  }
  async function prepare(item:Item,kind:'world'|'plugin',catalog:readonly {id:string;path:string}[]){
    const modules=item.flat?Object.entries(item.files).map(([id,component])=>({id,component})):kind==='plugin'?pluginComponents([item],path=>{
      if(!Object.hasOwn(item.files,path))throw Error('UNDECLARED_DEPENDENCY');
      return item.files[path]!;
    }):catalog.filter(c=>Object.hasOwn(item.files,c.path)).map(c=>({id:c.id,component:item.files[c.path]!}));
    const npm=new Set<string>();
    const graph=moduleGraph(modules,kind==='world'?npm:undefined);
    if([...graph.values()].some(deps=>deps.some(isStageImport)))throw Error('CROSS_PACKAGE_IMPORT');
    const code=new Map(await Promise.all(modules.map(async m=>[m.id,await compile(m.component)] as const)));
    const bundle=npm.size?item.files[worldNpmAsset]:undefined;
    if(npm.size&&!bundle)throw Error('PACKAGE_DEPENDENCY_MISSING');
    return {code,bundle,npm};
  }
  return {prepare,clear:()=>cache.clear()};
}
