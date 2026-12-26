import {createHash} from 'node:crypto';
import {createReadStream,createWriteStream,existsSync,renameSync} from 'node:fs';
import {lstat,mkdir,mkdtemp,readFile,rm} from 'node:fs/promises';
export {worldUI} from './stage-ui.js';
import {join} from 'node:path';
import {pipeline} from 'node:stream/promises';
import {Readable,Transform} from 'node:stream';
import {listPackageDirectory,resolvePackagePath} from './files.js';
import {readImportPackage,writeWorldPackageArchive} from './archive.js';
import {readComponents,readStyle,validateAssets} from './assets.js';
import {parseCardBytes,type WorldCard,type Content} from './card.js';

export type Input={format:'zip'|'json';bytes:Uint8Array|Readable};
export type Stage=Awaited<ReturnType<ReturnType<typeof createFiles>['prepare']>>;
export {parseCard,parseCardBytes} from './card.js';
export {WorldError} from './error.js';

export function createFiles(base:string) {
  const folder=join(base,'worlds');
  function installed(id:string){
    if(!/^[a-z0-9][a-z0-9_-]{0,127}$/.test(id))throw Error('INVALID_WORLD_ID');
    return join(folder,id);
  }
  const remove=(path:string)=>rm(path,{recursive:true,force:true});
  async function temporary(){
    await mkdir(folder,{recursive:true});
    if(!(await lstat(folder)).isDirectory()) throw Error('INVALID_WORLD_DIRECTORY');
    const root=await mkdtemp(join(base,'.world-'));
    return {root,dispose:()=>remove(root)};
  }
  async function prepare(input:Input,signal?:AbortSignal){
    const {format}=input;
    if(format!=='zip'&&format!=='json') throw Error('INVALID_WORLD_FORMAT');
    signal?.throwIfAborted();
    const temp=await temporary();
    const root=join(temp.root,'next');
    const digest=createHash('sha256');
    let size=0;
    try {
      await mkdir(join(root,'source'),{recursive:true});
      await mkdir(join(root,'package'));
      const stream=input.bytes instanceof Uint8Array?Readable.from([input.bytes]):input.bytes;
      await pipeline(stream,new Transform({transform(chunk:Buffer,_,done){size+=chunk.length;digest.update(chunk);done(null,chunk);}}),
        createWriteStream(join(root,'source','original.'+format),{flags:'wx'}),{signal});
      const card=await readImportPackage({root,format},signal);
      const hash=digest.digest('hex');
      signal?.throwIfAborted();
      function publish<T>(id:string,replace:boolean,commit:()=>T) {
        signal?.throwIfAborted();
        const dest=installed(id),old=join(temp.root,'old');
        if(existsSync(dest)!==replace) throw Error('WORLD_DIRECTORY_CONFLICT');
        if(replace)renameSync(dest,old);
        let moved=false;
        try {
          renameSync(root,dest);
          moved=true;
          return commit();
        }catch(error) {
          try {
            if(moved)renameSync(dest,root);
            if(replace)renameSync(old,dest);
          }catch(restore){
            temp.dispose=async()=>{};
            throw new AggregateError([error,restore],'WORLD_RESTORE_FAILED '+temp.root);
          }
          throw error;
        }
      }
      return {card,hash,size,publish,dispose:()=>temp.dispose()};
    }catch(error){await temp.dispose();throw error;}
  }
  const resolve=(id:string,path:string)=>resolvePackagePath(join(installed(id),'package'),path);
  async function original(id:string){
    const root=join(installed(id),'source');
    const format=existsSync(join(root,'original.zip'))?'zip':'json';
    const file=await resolvePackagePath(root,'original.'+format);
    return {format,...file};
  }
  async function pack(root:string,card?:WorldCard,author=false) {
    const names=await listPackageDirectory(root,author);
    const data=card??parseCardBytes(await readFile((await resolvePackagePath(root,'world.json')).path));
    const lookup=(name:string)=>resolvePackagePath(root,name);
    await validateAssets(data,lookup);
    const temp=await temporary();
    try {
      const path=await writeWorldPackageArchive(temp.root,names.filter(k=>k!=='world.json'),data,lookup);
      return {path,dispose:temp.dispose};
    }catch(error){await temp.dispose();throw error;}
  }
  return {prepare,original,resolve,
    export:(id:string,card:WorldCard)=>pack(join(installed(id),'package'),card),
    async author(root:string,signal?:AbortSignal){
      const output=await pack(root,undefined,true);
      try{return await prepare({format:'zip',bytes:createReadStream(output.path)},signal);}finally{await output.dispose();}
    },
    style:(id:string,uri:string)=>readStyle(uri,path=>resolve(id,path)),
    components:(id:string,ui:Content['ui']|null,ids:readonly string[])=>readComponents(ui?.components??[],ids,path=>resolve(id,path)),
    remove:(id:string)=>remove(installed(id)),
  };
}
export type Files=ReturnType<typeof createFiles>;
export {WORLD_CARD_VERSION} from './world-card-version.js';
