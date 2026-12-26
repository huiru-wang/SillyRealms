import {createHash} from 'node:crypto';
import {load,JSON_SCHEMA} from 'js-yaml';
import {z} from 'zod';

export const limit=512*1024;
export type View={
  list(path:string):Promise<{name:string;directory:boolean}[]>;
  chunks(path:string,signal:AbortSignal):AsyncIterable<Buffer>;
};
export type Entry={path:string;kind:'main'|'script'|'reference'|'asset';bytes:number;digest:string};
export type Skill={name:string;description:string;disableModelInvocation:boolean;revision:string;entries:Entry[]};
export type BoundSkill=Skill & {provider:string;instance:string;view:View;signal:AbortSignal};
const header=z.object({name:z.string().optional(),description:z.string().trim().min(1),
  'disable-model-invocation':z.boolean().default(false)});
export const decode=(bytes:Buffer)=>new TextDecoder('utf-8',{fatal:true}).decode(bytes);
export function parseMain(name:string,text:string){
  const match=/^---\r?\n([^]*?)\r?\n---(?:\r?\n|$)/.exec(text.replace(/^\uFEFF/,''));
  if(!match||match[1]!.length>16384)throw Error('INVALID_SKILL_HEADER');
  const info=header.parse(load(match[1]!,{schema:JSON_SCHEMA}));
  const content=text.slice(text.indexOf(match[0])+match[0].length);
  if(!content.trim()||name.length>64||!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)||(info.name??name)!==name)
    throw Error('INVALID_SKILL');
  return {description:info.description,disableModelInvocation:info['disable-model-invocation'],content};
}
export const rootOf=(s:{provider:string;name:string})=>'/skills/'+s.provider+'/'+s.name+'/';
export function mainItem(s:Skill & {provider:string},content:string,run:boolean,read=true){
  const root=rootOf(s);
  return {path:root+'SKILL.md',status:'ok',revision:s.revision,root,content,
    files:read?s.entries.filter(e=>e.kind!=='main'&&(!run||e.kind!=='script')).map(e=>e.path):[],
    scripts:run?s.entries.filter(e=>e.kind==='script').map(e=>e.path):[]};
}
const digest=(data:string)=>createHash('sha256').update(data).digest('hex');
export async function discover(view:View,provider:string,version:string,signal:AbortSignal){
  const skills:Skill[]=[];
  const seen=new Set<string>();
  async function list(path:string){
    signal.throwIfAborted();
    const rows=(await view.list(path)).filter(e=>!e.name.startsWith('.'));
    for(const {name} of rows){
      const key=path+'/'+name.normalize('NFC').toLowerCase();
      if(seen.has(key)||/[\\/%*?:\[\]]/.test(name))throw Error('INVALID_SKILL_PATH');
      seen.add(key);
    }
    return rows.sort((a,b)=>a.name<b.name?-1:1);
  }
  for(const {name,directory} of await list('skills')){
    if(!directory)continue;
    const base='skills/'+name;
    const children=await list(base);
    if(!children.some(e=>e.name==='SKILL.md'&&!e.directory))continue;
    const entries:Entry[]=[];
    async function add(path:string,kind:Entry['kind']){
      const hash=createHash('sha256'),chunks:Buffer[]=[];
      let bytes=0;
      for await(const chunk of view.chunks(base+'/'+path,signal)){
        bytes+=chunk.length;
        hash.update(chunk);
        if(kind==='main'||kind==='script'){
          if(bytes>limit)throw Error('SKILL_TOO_LARGE');
          chunks.push(chunk);
        }
      }
      entries.push({path,kind,bytes,digest:hash.digest('hex')});
      return decode(Buffer.concat(chunks));
    }
    try{
      const {content,...info}=parseMain(name,await add('SKILL.md','main'));
      async function walk(path:string,kind:'reference'|'asset'|'script'){
        for(const child of await list(base+'/'+path)){
          const relative=path+'/'+child.name;
          if(kind==='script'&&(child.directory||!/^([a-z][a-z0-9_-]*)\.js$/.test(child.name))){
            console.warn({code:'UNSUPPORTED_SKILL_SCRIPT',provider,name,path:relative});
          }else if(child.directory)await walk(relative,kind);
          else await add(relative,kind);
        }
      }
      for(const row of children)if(row.directory){
        if(row.name==='references')await walk(row.name,'reference');
        if(row.name==='assets')await walk(row.name,'asset');
        if(row.name==='scripts')await walk(row.name,'script');
      }
      entries.sort((a,b)=>a.path<b.path?-1:1);
      const skill={name,...info,entries,revision:digest(JSON.stringify([version,name,entries]))};
      if(Buffer.byteLength(JSON.stringify({items:[mainItem({...skill,provider},content,true)]}))>limit)throw Error('SKILL_TOO_LARGE');
      skills.push(skill);
    }catch{
      signal.throwIfAborted();
      throw Object.assign(Error('INVALID_REQUEST'),{packageField:provider+'.'+base+'/SKILL.md'});
    }
  }
  return skills;
}
export async function bytesOf(s:BoundSkill,entry:Entry,signal:AbortSignal,verifyOnly=false){
  const parts:Buffer[]=[];
  let bytes=0;
  const hash=createHash('sha256');
  const active=AbortSignal.any([signal,s.signal]);
  active.throwIfAborted();
  for await(const part of s.view.chunks('skills/'+s.name+'/'+entry.path,active)){
    bytes+=part.length;
    if(bytes>entry.bytes)throw Error('SKILL_CHANGED');
    if(!verifyOnly)parts.push(part);
    hash.update(part);
  }
  active.throwIfAborted();
  if(hash.digest('hex')!==entry.digest)throw Error('SKILL_CHANGED');
  return Buffer.concat(parts);
}
