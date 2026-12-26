import {createHash} from 'node:crypto';
import {mkdir,mkdtemp,rm,lstat,readdir} from 'node:fs/promises';
import {mkdirSync,mkdtempSync,rmdirSync,lstatSync,existsSync,renameSync,createWriteStream} from 'node:fs';
import {join} from 'node:path';
import {Readable,Transform} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {unpack} from '../../infra/files/zip.js';
import {packageAt,preparePackage} from './files.js';
import {identity} from './manifest.js';

export const maxArchive=64*1024*1024;
export async function cleanCandidates(root:string){
  const dir=join(root,'plugins');
  await mkdir(dir,{recursive:true});
  if(!(await lstat(dir)).isDirectory())throw Error('PLUGIN_PATH');
  for(const item of await readdir(dir,{withFileTypes:true})){
    if(!item.isDirectory()||!/^\.install-[a-zA-Z0-9]{6}$/.test(item.name))continue;
    const path=join(dir,item.name);
    // Never discard a backup left by an interrupted publish.
    if((await readdir(path)).every(name=>name==='source.zip'||name==='contents'))
      await rm(path,{recursive:true,force:true});
  }
}
export function location(root:string,id:string,version:string,create=true){
  identity.parse({id,version});
  let dir=join(root,'plugins');
  for(const segment of id.split('/')){
    if(!lstatSync(dir).isDirectory())throw Error('PLUGIN_PATH');
    dir=join(dir,segment);
    if(create&&!existsSync(dir))mkdirSync(dir);
  }
  if(!lstatSync(dir).isDirectory())throw Error('PLUGIN_PATH');
  return join(dir,version);
}
// Keep the filesystem move and the database commit in one synchronous turn.
// A missing package must not prevent removal of a broken installation.
export function withdraw(root:string,id:string,version:string,commit:()=>void){
  let source:string|undefined;
  try{
    const path=location(root,id,version,false);
    const stat=lstatSync(path);
    if(!stat.isDirectory()&&!stat.isFile())throw Error('PLUGIN_PATH');
    source=path;
  }catch(error){
    if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;
  }
  // Missing files must stay missing for old readers, even after a same-version install.
  const tmp=mkdtempSync(join(root,'plugins','.install-'));
  const backup=join(tmp,'previous');
  let moved=false;
  try{
    if(source){
      renameSync(source,backup);
      moved=true;
    }
    commit();
  }catch(error){
    if(moved&&source){
      try{renameSync(backup,source);}
      catch(restore){throw new AggregateError([error,restore],'PLUGIN_RESTORE_FAILED');}
    }
    try{rmdirSync(tmp);}catch{console.error({code:'PLUGIN_CLEANUP_FAILED'});}
    throw error;
  }
  return {backup,async cleanup(){
    // Mark only committed, drained files as disposable by cleanCandidates on restart.
    if(moved)renameSync(backup,join(tmp,'contents'));
    await rm(tmp,{recursive:true,force:true});
  }};
}
type StageOptions={sha256?:string;wrapped?:boolean;onDownload?:(bytes:number)=>void;onVerify?:()=>void};
async function extract(root:string,bytes:Uint8Array|Readable,signal:AbortSignal,{wrapped,sha256,onDownload,onVerify}:StageOptions){
  const directory=join(root,'plugins');
  await mkdir(directory,{recursive:true});
  if(!(await lstat(directory)).isDirectory())throw Error('PLUGIN_PATH');
  const tmp=await mkdtemp(join(directory,'.install-'));
  let retain=false;
  const cleanup=async()=>{if(!retain)await rm(tmp,{recursive:true,force:true});};
  try {
    const source=join(tmp,'source.zip'),stage=join(tmp,'contents');
    const hash=sha256?createHash('sha256'):undefined;
    let size=0,nextReport=0;
    const limit=new Transform({transform(chunk:Buffer,_enc,next){
      size+=chunk.length;
      hash?.update(chunk);
      if(size>maxArchive)return next(Error('PLUGIN_SIZE_LIMIT'));
      if(onDownload&&Date.now()>=nextReport){
        nextReport=Date.now()+400;
        onDownload(size);
      }
      next(null,chunk);
    }});
    await pipeline(bytes instanceof Uint8Array?Readable.from([bytes]):bytes,limit,createWriteStream(source,{flags:'wx'}),{signal});
    if(hash&&hash.digest('hex')!==sha256)throw Error('PLUGIN_DIGEST_MISMATCH');
    onVerify?.();
    await mkdir(stage);
    try{
      await unpack(source,stage,'manifest.json',()=>true,signal,'all',{entries:4096,bytes:256*1024*1024,manifest:256*1024,wrapper:true});
    }catch(error){
      signal.throwIfAborted();
      if(error instanceof Error&&('code' in error||error.message==='PLUGIN_SIZE_LIMIT'))throw error;
      throw Error('INVALID_PLUGIN_PACKAGE',{cause:error});
    }
    const bare=existsSync(join(stage,'manifest.json'));
    if(bare&&wrapped)throw Error('INVALID_PLUGIN_PACKAGE');
    const contents=bare?stage:join(stage,(await readdir(stage))[0]!);
    return {tmp,stage:contents,cleanup,retainBackup:()=>{retain=true;}};
  }catch(error){await cleanup();throw error;}
}
export async function stagePackage(root:string,bytes:Uint8Array|Readable,signal:AbortSignal,options:StageOptions={}){
  const {tmp,stage,cleanup,retainBackup}=await extract(root,bytes,signal,options);
  try{
    const candidate=await preparePackage(stage,signal);
    const {id,version}=candidate.manifest;
    function publish(previousVersion:string|undefined,commit:(bundle:ReturnType<typeof packageAt>)=>void){
      const dest=location(root,id,version),backup=join(tmp,'previous');
      const previous=existsSync(dest);
      const older=previousVersion&&previousVersion!==version?location(root,id,previousVersion):undefined;
      const old=older&&existsSync(older)?older:undefined;
      const retired=join(tmp,'retired');
      if(previous)renameSync(dest,backup);
      let moved=false,relocated=false;
      try{
        renameSync(stage,dest);moved=true;
        if(old){renameSync(old,retired);relocated=true;}
        commit(packageAt(dest,candidate.skills));
        return old?retired:previous?backup:undefined;
      }catch(error){
        try {if(relocated&&old)renameSync(retired,old);if(moved)renameSync(dest,stage);if(previous)renameSync(backup,dest);}
        catch(restore){retainBackup();throw new AggregateError([error,restore],'PLUGIN_RESTORE_FAILED');}
        throw error;
      }
    }
    return {candidate,publish,cleanup};
  }catch(error){await cleanup();throw error;}
}
