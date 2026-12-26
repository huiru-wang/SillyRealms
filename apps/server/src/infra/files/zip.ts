import { createWriteStream } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { crc32 } from 'node:zlib';
import { open as openZip, type Entry, type ZipFile as InputZip } from 'yauzl';
import {validatePackagePath} from './package-path.js';
function archive(path:string):Promise<InputZip> {
  return new Promise((resolve,reject)=>openZip(path,{lazyEntries:true,decodeStrings:true,validateEntrySizes:true,strictFileNames:true},(error,value)=>error?reject(error):resolve(value!)));
}
function entryStream(zip:InputZip,entry:Entry):Promise<Readable> {
  return new Promise((resolve,reject)=>zip.openReadStream(entry,(error,value)=>error?reject(error):resolve(value!)));
}
export async function unpack(archivePath:string,directory:string,manifestName:string,allowed:(name:string,directory:boolean)=>boolean,signal?:AbortSignal,extract:'all'|'manifest'='all',limits?:{entries:number;bytes:number;manifest:number;wrapper:boolean}):Promise<void> {
  const zip=await archive(archivePath);
  let manifest=false,bytesLeft=limits?.bytes??Infinity,entries=0;
  let wrapper:string|undefined;
  const roots=new Set<string>();
  const seen=new Set<string>(),names=new Map<string,string>(),files=new Set<string>(),directories=new Set<string>();
  await new Promise<void>((resolve,reject)=>{
    let settled=false;
    const fail=(error:unknown)=>{if(settled)return;settled=true;zip.close();reject(error);};
    zip.on('error',fail);
    zip.on('end',()=>{if(settled)return;settled=true;if(manifest||wrapper&&roots.size===1)resolve();else reject(new Error('ZIP 根目录缺少 '+manifestName));});
    zip.on('entry',(entry:Entry)=>{
      void (async()=>{
        if(entry.isEncrypted())throw new Error('不支持加密 ZIP');
        const directoryEntry=entry.fileName.endsWith('/');
        const name=validatePackagePath(directoryEntry?entry.fileName.slice(0,-1):entry.fileName);
        signal?.throwIfAborted();
        if(!allowed(name,directoryEntry))throw Error('INVALID_ARCHIVE_ENTRY');
        if(name===manifestName&&directoryEntry)throw new Error(manifestName+' 必须是文件');
        const mode=(entry.externalFileAttributes>>>16)&0o170000;
        if(mode && mode!==(directoryEntry?0o040000:0o100000))throw new Error('ZIP 不支持符号链接或特殊文件');
        const key=name.normalize('NFC').toLowerCase();
        if(seen.has(key))throw new Error('ZIP 存在重复路径：'+name);
        seen.add(key);
        const segments=name.split('/');
        for(let i=1;i<=segments.length;i++){
          const prefix=segments.slice(0,i).join('/'),normalized=prefix.normalize('NFC').toLowerCase();
          const prior=names.get(normalized);
          if(prior!==undefined&&prior!==prefix)throw new Error('ZIP 路径大小写或 Unicode 冲突：'+name);
          if(i<segments.length||directoryEntry){
            if(files.has(normalized))throw new Error('ZIP 文件与目录冲突：'+name);
            directories.add(normalized);
          }
          names.set(normalized,prefix);
        }
        if(!directoryEntry){
          if(directories.has(key))throw new Error('ZIP 文件与目录冲突：'+name);
          files.add(key);
        }
        if(!Number.isSafeInteger(entry.uncompressedSize)||entry.uncompressedSize<0)throw new Error('ZIP 文件超过大小限制：'+name);
        if(limits){
          roots.add(segments[0]!);
          bytesLeft-=entry.uncompressedSize;
          if(++entries>limits.entries||bytesLeft<0)throw Error('PLUGIN_SIZE_LIMIT');
          if(!directoryEntry&&segments.at(-1)===manifestName){
            if(entry.uncompressedSize>limits.manifest)throw Error('PLUGIN_SIZE_LIMIT');
            if(limits.wrapper&&segments.length===2){
              if(manifest||wrapper)throw Error('INVALID_ARCHIVE_ENTRY');
              wrapper=segments[0];
            }
            if(segments.length===1&&wrapper)throw Error('INVALID_ARCHIVE_ENTRY');
          }
        }
        if(extract==='manifest'&&name!==manifestName)return;
        const target=join(directory,...segments);
        if(directoryEntry){
          if(entry.uncompressedSize!==0)throw new Error('ZIP 目录包含非法数据');
          await mkdir(target,{recursive:true,mode:0o700});
          return;
        }
        await mkdir(dirname(target),{recursive:true,mode:0o700});
        let bytes=0,crc=0;
        const guard=new Transform({transform(chunk:Buffer,_encoding,callback){
          bytes+=chunk.length;
          if(bytes>entry.uncompressedSize){callback(new Error('ZIP 实际解压大小无效：'+name));return;}
          crc=crc32(chunk,crc);
          callback(null,chunk);
        }});
        await pipeline(await entryStream(zip,entry),guard,createWriteStream(target,{flags:'wx',mode:0o600}),{signal});
        if(bytes!==entry.uncompressedSize||(crc>>>0)!==(entry.crc32>>>0))throw new Error('ZIP 文件校验失败：'+name);
        if(name===manifestName)manifest=true;
      })().then(()=>{if(!settled)zip.readEntry();},fail);
    });
    zip.readEntry();
  });
}
