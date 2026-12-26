import {join} from 'node:path';
import {readFileSync,lstatSync,createReadStream,openSync} from 'node:fs';
import {z} from 'zod';
import {validatePackagePath} from '../../infra/files/package-path.js';
import {pluginComponents} from '@sillyrealms/ui-compiler/allowed';
import {readdir,lstat} from 'node:fs/promises';
import {parsePreset,type CatalogInfo,type Preset} from '../presets/index.js';
import {discover,type Skill,type View} from '../skills/index.js';
import {parseManifest} from './manifest.js';
import type {ComponentDeclaration} from '@sillyrealms/contracts/stage';

export async function preparePackage(root:string,signal:AbortSignal){
  const opened=openPackage(root);
  const {manifest,view}=opened;
  return packageAt(root,await discover(view,manifest.id,manifest.version,signal),opened);
}
function openPackage(root:string){
  if(!lstatSync(root).isDirectory())throw Error('INVALID_PLUGIN_DIRECTORY');
  function locate(relative:string){
    let path=root;
    for(const part of validatePackagePath(relative).split('/')){
      path=join(path,part);
      if(lstatSync(path).isSymbolicLink())throw Error('INVALID_PLUGIN_PATH');
    }
    const stat=lstatSync(path);
    if(!stat.isFile())throw Error('PLUGIN_FILE_MISSING');
    return {path,stat};
  }
  function read(relative:string){return new TextDecoder('utf-8',{fatal:true}).decode(readFileSync(locate(relative).path));}
  const manifest=parseManifest(JSON.parse(read('manifest.json')));
  const view:View={
    async list(path){
      let dir=root;
      for(const part of validatePackagePath(path).split('/')){
        dir=join(dir,part);
        const stat=await lstat(dir).catch(error=>{
          if(path==='skills'&&error.code==='ENOENT')return;
          throw error;
        });
        if(!stat)return [];
        if(!stat.isDirectory())throw Error('INVALID_PLUGIN_PATH');
      }
      return (await readdir(dir,{withFileTypes:true})).map(e=>{
        if(!e.isFile()&&!e.isDirectory())throw Error('INVALID_PLUGIN_PATH');
        return {name:e.name,directory:e.isDirectory()};
      });
    },
    chunks:(path,signal)=>{
      signal.throwIfAborted();
      const file=locate(path).path;
      return createReadStream(file,{signal,fd:openSync(file,'r')});
    },
  };
  return {view,read,locate,manifest,relocate(path:string){root=path;}};
}
export function packageAt(root:string,skills:Skill[],opened=openPackage(root)){
  const {view,read,locate,manifest}=opened;
  if(!manifest.settings&&!manifest.runtime&&!manifest.agent&&!manifest.ui&&!skills.length)throw Error('INVALID_REQUEST');
  const provider=manifest.runtime?.provider;
  const translations=Object.fromEntries(Object.entries(manifest.locales??{}).map(([lang,path])=>[lang,
    z.object({name:z.string().trim().min(1).optional(),description:z.string().optional()}).parse(JSON.parse(read(path)))]));
  const catalogInfo:CatalogInfo={id:manifest.id,title:manifest.name,...manifest.locales&&{translations},...manifest.author&&{author:manifest.author},
    variables:provider?.variables??[],context:!!provider?.context,hooks:manifest.runtime?.hooks??[],
    tools:provider?.tools??[],skills:skills.map(({name,description,disableModelInvocation,revision})=>({name,description,disableModelInvocation,revision}))};
  if(manifest.icon)locate(manifest.icon);
  const catalog=new Map(manifest.ui?.components?.map(c=>[c.id,c.path]));
  function source(path:string){
    if(!path.startsWith('components/')&&(!path.endsWith('.json')||path.includes('/')||path==='manifest.json'))throw Error('INVALID_DEPENDENCY');
    return read(path);
  }
  function setting(){
    if(!manifest.settings)throw Error('PLUGIN_SETTINGS_MISSING');
    return {entry:'Setting',items:pluginComponents([{id:'Setting',path:manifest.settings}],source)};
  }
  function components(entries:readonly ComponentDeclaration[]){
    for(const entry of entries)if(catalog.get(entry.id)!==entry.path)throw Error('UNKNOWN_COMPONENT');
    return entries.map(({id,path})=>{
      const files:Record<string,string>={};
      pluginComponents([{id,path}],file=>files[file]=source(file));
      return {id,path,files};
    });
  }
  for(const field of ['settings','ui.components'] as const){
    try{
      if(field==='settings'&&manifest.settings)setting();
      if(field==='ui.components'&&catalog.size)pluginComponents(manifest.ui!.components!,source);
    }catch{
      throw Object.assign(Error('INVALID_REQUEST'),{packageField:manifest.id+'.manifest.json.'+field});
    }
  }
  const script=manifest.runtime?read(manifest.runtime.path):null;
  let preset:Preset|undefined;
  if(manifest.agent){
    const raw=parsePreset(JSON.parse(read(manifest.agent.path)));
    if(raw.id!==manifest.agent.id)throw Error('PRESET_ID_MISMATCH');
    preset=parsePreset({...raw,id:'plugin:'+manifest.id+'#'+raw.id});
  }
  function asset(relative:string){
    if(relative!==manifest.icon)validatePackagePath(relative,'assets');
    return locate(relative);
  }
  return {relocate:opened.relocate,manifest,skills,view,catalogInfo,script,preset,translations,setting,components,asset};
}
export type Package=ReturnType<typeof packageAt>;
