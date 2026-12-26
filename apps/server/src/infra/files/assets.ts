import {lstat,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {stageAsset,publishAsset,type AssetBody} from './staging.js';
import {parseSRAssetUri,validatePackagePath} from './package-path.js';
import {mediaType} from './media-type.js';
import {validateMedia} from './validate.js';

type Owner={ownerKind:'world'|'plugin';ownerId:string};
type File={path:string};
const prefix=(o:Owner)=>['uploads',o.ownerKind,Buffer.from(o.ownerId).toString('base64url')];
function parts(path:string){
  try{return validatePackagePath(path,'assets').split('/');}catch{throw Error('INVALID_ASSET_PATH');}
}
export function assets(root:string,installed:(owner:Owner,relative:string)=>Promise<File>){
  async function open(o:Owner,path:string) {
    const names=[...prefix(o),...parts(path)];
    let current=root;
    for(const [i,name] of names.entries()){
      current=join(current,name);
      const stat=await lstat(current).catch(e=>{if(e.code!=='ENOENT')throw e;});
      if(!stat)return installed(o,path);
      if(i===names.length-1?!stat.isFile():!stat.isDirectory())throw Error('INVALID_ASSET_PATH');
    }
    return {path:current};
  }
  async function read(o:Owner,uri:string,signal:AbortSignal,limit=10*1024*1024){
    const path=parseSRAssetUri(uri,'assets');
    const file=await open(o,path);
    if((await lstat(file.path)).size>limit)throw Error('INVALID_MEDIA');
    return {bytes:await readFile(file.path,{signal}),mimeType:mediaType(path)};
  }
  async function write(o:Owner,path:string,body:AssetBody,signal:AbortSignal,check:()=>void){
    const destination=[...prefix(o),...parts(path)];
    const created=await stageAsset(root,body,signal,async file=>{
      const mime=mediaType(path);
      const bytes=await readFile(file,{signal});
      if(mime==='application/json'||mime==='text/plain'){
        const value=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
        if(mime==='application/json')JSON.parse(value);
      }else validateMedia(bytes,mime);
      return publishAsset(file,root,destination,()=>{signal.throwIfAborted();check();});
    });
    return {uri:'sr-asset://'+path,created};
  }
  async function batch(o:Owner,path:string,files:{name:string;bytes:Uint8Array}[],signal:AbortSignal,check:()=>void){
    const destination=[...prefix(o),...parts(path)];
    for(const file of files)validateMedia(file.bytes,mediaType(file.name));
    await stageAsset(root,{files},signal,file=>publishAsset(file,root,destination,()=>{signal.throwIfAborted();check();}));
    return files.map(v=>'sr-asset://'+path+'/'+v.name);
  }
  return {open,read,write,batch};
}
export type Assets=ReturnType<typeof assets>;
