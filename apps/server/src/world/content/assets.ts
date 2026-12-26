import {inspectModule,moduleGraph,isStageImport,worldNpmAsset} from "@sillyrealms/ui-compiler/allowed";
import {stageStyle} from './stage-style.js';
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { decodeHTMLAttribute, decodeHTMLStrict } from 'entities';
import { parseSRAssetUri } from '../../infra/files/package-path.js';
import { CardError, type WorldCard } from './validation.js';
import type { PackageFile } from './files.js';

type Components = NonNullable<NonNullable<WorldCard['data']['ui']>['components']>;
type FileResolver = (path: string) => Promise<PackageFile>;
type ResourceReference = { uri: string; location: string; literal?: boolean };

export function readableReason(error:unknown):string {
  if(error instanceof CardError)return error.reason;
  const code=(error as NodeJS.ErrnoException)?.code;
  if(code==='ENOENT')return '文件不存在';
  if(code==='EACCES'||code==='EPERM')return '文件无法读取';
  if (code) return '文件读取失败';
  return error instanceof Error ? error.message : '文件读取失败';
}

/** Inspect declared display resources; never scan arbitrary component source or prompts. */
function resourceReferences(card:WorldCard):ResourceReference[] {
  const references:ResourceReference[]=[];
  const add=(value:string|undefined,location:string,literal?:boolean)=>{
    if(value && /^sr-asset:/i.test(value.trim()))references.push({uri:value,location,...(literal!==undefined && {literal})});
  };
  card.data.resources?.forEach((group, g) => group.items.forEach((item, i) =>
    add(item.asset, '$.data.resources[' + g + '].items[' + i + '].asset', true)));
  add(card.data.cover,'$.data.cover');
  const prose=(value:string|undefined,location:string)=>{
    if(!value)return;
    // Code examples are not resources. Markdown/HTML display attributes are checked separately.
    const text=value.replace(/(^|\n)(?:\x60{3,}|~{3,})[^\n]*\n[\s\S]*?(?:\n(?:\x60{3,}|~{3,})[^\n]*(?=\n|$)|$)/g,'')
      .replace(/\x60[^\x60\n]*\x60/g,'');
    for(const match of text.matchAll(/\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi))add(decodeHTMLAttribute(match[1]??match[2]??match[3]??''),location);
    for(const match of text.matchAll(/!\[[^\]]*\]\(\s*(?:<([^>]+)>|([^\s)]+))/g))add(decodeHTMLStrict(match[1]??match[2]??''),location);
  };
  const presentation=(value:WorldCard['data']['presentation'],location:string)=>{
    if(value?.type==='markdown')prose(value.text,location+'.text');
  };
  presentation(card.data.presentation,'$.data.presentation');
  card.data.characters.forEach((item,index)=>{
    add(item.avatar,'$.data.characters['+index+'].avatar');
    presentation(item.presentation,'$.data.characters['+index+'].presentation');
  });
  card.data.openings.forEach((item,index)=>{
    prose(item.content,'$.data.openings['+index+'].content');
    presentation(item.presentation,'$.data.openings['+index+'].presentation');
  });
  card.data.lorebook?.entries.forEach((item,index)=>prose(item.prompt,'$.data.lorebook.entries['+index+'].prompt'));
  card.data.ui?.message_rules?.forEach((item,index)=>{
    if(item.replacement.type!=='component')prose(item.replacement.text,'$.data.ui.message_rules['+index+'].replacement.text');
  });
  return references;
}

export async function readComponent(component:Components[number], resolve:FileResolver):Promise<string> {
  return readSource(parseSRAssetUri(component.path,'components'),resolve);
}
async function readSource(relative:string,resolve:FileResolver){
  const file=await resolve(relative);
  const handle=await open(file.path,constants.O_RDONLY|constants.O_NOFOLLOW);
  try {
    const stat=await handle.stat();
    if(!stat.isFile()||stat.dev!==file.stat.dev||stat.ino!==file.stat.ino)throw new Error('组件文件已变化');
    const source=new TextDecoder('utf-8',{fatal:true}).decode(await handle.readFile());
    if(!source.trim())throw new Error('组件源码为空');
    return source;
  }finally{await handle.close();}
}

export async function readStyle(uri:string,resolve:FileResolver){
  const path=parseSRAssetUri(uri,'assets');
  const {style,files}=stageStyle(await readSource(path,async name=>{
    const file=await resolve(name);
    if(file.stat.size>65536)throw Error('CSS 文件过大');
    return file;
  }),path);
  for(const name of files)await resolve(name);
  return style;
}

export async function validateAssets(card:WorldCard, resolve:FileResolver|null):Promise<void> {

  if(card.data.ui?.style){
    if(!resolve)throw new CardError('$.data.ui.style','包内样式需要 ZIP');
    try{await readStyle(card.data.ui.style,resolve);}catch(e){throw new CardError('$.data.ui.style',readableReason(e));}
  }
  const entries:{id:string;component:string}[]=[];
  for(const [index,item] of (card.data.ui?.components??[]).entries()){
    const location='$.data.ui.components['+index+']';
    if(item.path!==undefined&&!resolve)throw new CardError(location+'.path','JSON 导入不支持包内组件，请使用 ZIP');
    try {
      entries.push({id:item.id,component:await readComponent(item,resolve!)});
    }catch(error){throw new CardError(location+'.path',readableReason(error));}
  }
  const npm=new Set<string>();
  try{moduleGraph(entries,npm);}
  catch(error){throw new CardError('$.data.ui.components',readableReason(error));}
  if(npm.size&&resolve)await resolve(worldNpmAsset);

  for(const item of resourceReferences(card)){
    if(!resolve)throw new CardError(item.location,'JSON 导入不支持 sr-asset 包内资源，请使用 ZIP');
    let path:string;
    try {path=parseSRAssetUri(item.uri,'assets');}
    catch {throw new CardError(item.location,'无效的包内资源地址：'+item.uri);}
    // Regex replacements may construct a resource name using captured groups.
    if(!item.literal && /\$(?:\d+|<[^>]+>)/.test(path))continue;
    try {await resolve(path);}
    catch(error){throw new CardError(item.location,path+'：'+readableReason(error));}
  }
}


export async function readComponents(items:Components,ids:readonly string[],resolve:FileResolver){
  const catalog=new Map(items.map(c=>[c.id,c]));
  const loaded=new Map<string,string>();
  const output=[];
  let bundle:string|undefined;
  for(const id of ids){
    const files:Record<string,string>={};
    const npm=new Set<string>();
    const pending=new Set<string>();
    async function visit(key:string) {
      if(pending.has(key)) throw Error('COMPONENT_CYCLE');
      const item=catalog.get(key);
      if(!item) throw Error('COMPONENT_MISSING');
      const path=parseSRAssetUri(item.path,'components');
      if(files[path])return;
      pending.add(key);
      const code=loaded.get(key)??await readComponent(item,resolve);
      loaded.set(key,code);
      for(const next of inspectModule(code,new Set(catalog.keys()),npm)) if(!isStageImport(next))await visit(next);
      files[path]=code;
      pending.delete(key);
    }
    await visit(id);
    if(npm.size){
      bundle??=await readSource(worldNpmAsset,resolve);
      files[worldNpmAsset]=bundle;
    }
    output.push({id,path:parseSRAssetUri(catalog.get(id)!.path,'components'),files});
  }
  return output;
}
