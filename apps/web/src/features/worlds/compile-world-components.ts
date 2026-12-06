import {loadStagePackage, withStagePackage} from './stage-package';
import {i18n} from '../../i18n/instance.ts';
import type {ComponentSource} from '../../../../../packages/sr-ui-compiler/src/modules.js';
import {api,ApiError} from '../../api.js';
import type {WorldDetail} from './api/worlds.js';

import type { CompiledComponents } from '@sillyrealms/ui-compiler';
type ResolvedComponents={items:ComponentSource[];errors:Record<string,string>};

/** Keep manifest definitions separate from runtime source. Missing files never select inline fallback. */
export async function compileWorldComponents(
  world:WorldDetail,
  compile:(sources:ComponentSource[])=>Promise<CompiledComponents & {imports: string[]}>,
  signal?:AbortSignal,
  resolveImports = true,
):Promise<CompiledComponents> {
  const resolved=await api<ResolvedComponents>('v1/worlds/'+encodeURIComponent(world.id)+'/components',{signal});
  signal?.throwIfAborted();
  if(!resolved||!Array.isArray(resolved.items)||!resolved.errors||typeof resolved.errors!=='object'||
     resolved.items.some(item=>!item||typeof item.id!=='string'||typeof item.component!=='string')||
     Object.values(resolved.errors).some(value=>typeof value!=='string'))throw new ApiError('INVALID_RESPONSE',i18n.t('worlds:invalidComponentSourceResponse'));
  // Failed modules still belong to the ID graph, so dependants can report their original file error.
  const ids=new Set(resolved.items.map(item=>item.id));
  const sources=[...resolved.items,...Object.keys(resolved.errors).filter(id=>!ids.has(id)).map(id=>({id,component:''}))];
  const compiled=await compile(sources);
  signal?.throwIfAborted();
  const definitions=new Map((world.components??[]).map(item=>[item.id,item]));
  const errors:Record<string,string>=Object.create(null);
  for(const [id,reason] of Object.entries(compiled.errors)){
    const path=definitions.get(id)?.path;
    errors[id]=i18n.t('worlds:component')+id+(path?'（'+path+'）':'')+'：'+reason;
  }
  Object.assign(errors,resolved.errors);
  const work = {code:compiled.code,errors,imports:compiled.imports};
  if (resolveImports && compiled.imports.length) {
    return withStagePackage(work, await loadStagePackage(signal));
  }
  return work;
}
