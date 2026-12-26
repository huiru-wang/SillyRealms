import {z} from 'zod';
import {distribution} from '../infra/distribution/index.js';
import {preinstalledPlugin} from '../platform/plugins/index.js';
import {parsePreset} from '../platform/presets/index.js';

const id=z.string().min(1);
const item=z.object({id,file:id});
const list=z.object({agents:z.array(item),worlds:z.array(item.extend({name:id})).default([]),
  preinstalledPlugins:z.array(preinstalledPlugin).default([]),
  plugins:z.array(item.extend({version:id})).default([]),themes:z.array(item).default([]),interfaceThemes:z.array(id).default([])});
export async function readDistribution(root:string,dataRoot:string){
  const files=await distribution(root,dataRoot);
  const manifest=list.parse(await files.json('manifest.json'));
  const definitions=await Promise.all(manifest.agents.map(async entry=>{
    const def=parsePreset(await files.json('agents',entry.file));
    if(def.id!==entry.id)throw Error('DISTRIBUTION_ID_MISMATCH');
    return def;
  }));
  const standard=definitions.find(d=>d.id==='narrative');
  if(!standard||new Set(definitions.map(d=>d.id)).size!==definitions.length)throw Error('INVALID_STANDARD');
  return {files,manifest,standard,other:definitions.filter(d=>d!==standard)};
}
