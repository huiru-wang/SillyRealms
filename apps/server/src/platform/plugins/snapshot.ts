import {createHash} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {download,latest} from './github.js';
import {maxArchive} from './archive.js';
import {preinstalledPlugin,stagePreinstall} from './preinstall.js';
export {preinstalledPlugin} from './preinstall.js';

// Distribution tooling validates exactly the same archive as the offline installer.
export async function verifySnapshot(item:Parameters<typeof stagePreinstall>[1],input:Uint8Array){
  const root=await mkdtemp(join(tmpdir(),'sr-snapshot-'));
  try{
    const stage=await stagePreinstall(root,preinstalledPlugin.parse(item),input,AbortSignal.timeout(60_000));
    try{return stage.candidate.manifest;}finally{await stage.cleanup();}
  }finally{await rm(root,{recursive:true,force:true});}
}

export async function fetchSnapshot(repository:string){
  const signal=AbortSignal.timeout(120_000);
  const {github,manifest}=await latest(repository,signal);
  if(!manifest)throw Error('PLUGIN_INCOMPATIBLE');
  const chunks:Buffer[]=[];
  let size=0;
  for await(const chunk of await download(github,signal)){
    size+=chunk.length;
    if(size>maxArchive)throw Error('PLUGIN_SIZE_LIMIT');
    chunks.push(chunk);
  }
  const bytes=Buffer.concat(chunks);
  const {id,version}=manifest;
  const item=preinstalledPlugin.parse({...github,id,version,file:id.replace('/','--')+'.zip',
    sha256:createHash('sha256').update(bytes).digest('hex')});
  if(!isDeepStrictEqual(manifest,await verifySnapshot(item,bytes)))throw Error('PLUGIN_RELEASE_CONFLICT');
  return {item,bytes};
}
