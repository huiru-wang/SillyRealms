import {z} from 'zod';
import {matchesRepository,origin} from './github.js';
import {stagePackage} from './archive.js';
import {parts,pluginId,version} from './manifest.js';

export const preinstalledPlugin=origin.extend({
  id:pluginId,version:version.refine(v=>!parts(v)?.pre),
  file:z.string().regex(/^[a-z0-9][a-z0-9_.-]*\.zip$/),
  sha256:z.string().regex(/^[a-f0-9]{64}$/),
}).refine(item=>matchesRepository(item.id,item.repository));
type Entry=z.infer<typeof preinstalledPlugin>;
type Input=Parameters<typeof stagePackage>[1];
export type Preinstallation=Entry & {open:()=>Promise<Input>};

export async function stagePreinstall(root:string,item:Entry,input:Input,signal:AbortSignal){
  const stage=await stagePackage(root,input,signal,{wrapped:true,sha256:item.sha256});
  const {id,version}=stage.candidate.manifest;
  if(id!==item.id||version!==item.version){
    await stage.cleanup();
    throw Error('PLUGIN_RELEASE_CONFLICT');
  }
  return stage;
}
