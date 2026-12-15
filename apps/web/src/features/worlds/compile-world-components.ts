import {createPreviewCompiler} from './preview-compilation-cache';
import {worldNpmAsset} from '@sillyrealms/ui-compiler/stage-package';
import {worldAssetBaseUrl} from './resources';
import {hostFetch} from '../../transport/android';
import {loadStagePackage, withStagePackage,readComponentCatalog} from './stage-package';
import {i18n} from '../../i18n/instance.ts';
import type {ComponentSource} from '../../../../../packages/sr-ui-compiler/src/modules.js';
import {api,ApiError} from '../../api.js';
import type {WorldDetail} from './api/worlds.js';

import type { CompiledComponents } from '@sillyrealms/ui-compiler';
export type ResolvedComponents={contentKey:string;items:ComponentSource[];errors:Record<string,string>};

export async function readWorldSources(world:Pick<WorldDetail,'id'|'contentKey'>,signal?:AbortSignal) {
  const resolved=await api<ResolvedComponents>('v1/worlds/'+encodeURIComponent(world.id)+'/ui/component-sources',{signal});
  signal?.throwIfAborted();
  if(!resolved||!Array.isArray(resolved.items)||!resolved.errors||typeof resolved.errors!=='object'||
     resolved.items.some(item=>!item||typeof item.id!=='string'||typeof item.component!=='string')||
     Object.values(resolved.errors).some(value=>typeof value!=='string'))throw new ApiError('INVALID_RESPONSE',i18n.t('worlds:invalidComponentSourceResponse'));
  if (typeof resolved.contentKey!=='string' || !resolved.contentKey) throw new ApiError('INVALID_RESPONSE',i18n.t('worlds:invalidComponentSourceResponse'));
  if (resolved.contentKey!==world.contentKey) throw new ApiError('WORLD_CONTENT_CHANGED',i18n.t('worlds:invalidComponentSourceResponse'));
  return resolved;
}

const compileWorld=createPreviewCompiler(async(sources,entries)=>
  (await import('@sillyrealms/ui-compiler')).compileComponents(sources,true,entries));

type ComponentRequest =
  | {kind:'setting';owner:string;entry:string;items:ComponentSource[]}
  | {kind:'preview'|'stage';world:Pick<WorldDetail,'id'|'ui'|'contentKey'>;entries:string[];
     source?:ResolvedComponents;readCatalog?:()=>ReturnType<typeof readComponentCatalog>};

export async function loadComponents(request:ComponentRequest,signal?:AbortSignal):Promise<CompiledComponents> {
  signal?.throwIfAborted();
  const {compileComponents}=await import('@sillyrealms/ui-compiler');
  if (request.kind==='setting') {
    if (!request.entry || !request.items?.some(item=>item.id===request.entry)) throw Error('INVALID_RESPONSE');
    const compiled=await compileComponents(request.items,false,[request.entry]);
    const local={...compiled,pluginOwners:Object.fromEntries(Object.keys(compiled.code).map(id=>[id,request.owner]))};
    return compiled.imports.length ? withStagePackage(local,await loadStagePackage(signal,compiled.imports,false)) : local;
  }
  if (!request.entries.length) return {code:{},errors:{}};
  const world=request.world;
  const resolved=request.source ?? await readWorldSources(world,signal);
  // Failed modules still belong to the ID graph, so dependants can report their original file error.
  const ids=new Set(resolved.items.map(item=>item.id));
  const sources=[...resolved.items,...Object.keys(resolved.errors).filter(id=>!ids.has(id)).map(id=>({id,component:''}))];
  const compiled=await compileWorld(world.id,sources,request.entries);
  signal?.throwIfAborted();
  const definitions=new Map((world.ui?.components??[]).map(item=>[item.id,item]));
  const errors:Record<string,string>=Object.create(null);
  for(const [id,reason] of Object.entries(compiled.errors)){
    const path=definitions.get(id)?.path;
    errors[id]=i18n.t('worlds:component')+id+(path?'（'+path+'）':'')+'：'+reason;
  }
  for (const [id,error] of Object.entries(resolved.errors)) if (Object.hasOwn(compiled.errors,id)) errors[id]=error;
  const work:CompiledComponents = {...compiled,errors};
  const assetBaseUrl=worldAssetBaseUrl(location.origin,world.id);
  if (work.npmUsers?.length) {
    try {
      const response = await hostFetch(new URL(worldNpmAsset, assetBaseUrl!).href, {signal, cache:'no-store'});
      if (!response.ok) throw Error('HTTP ' + response.status);
      work.npmBundle = await response.text();
    } catch (error) {
      signal?.throwIfAborted();
      for (const id of work.npmUsers) work.errors[id] = '加载世界卡 npm 依赖失败：' + String(error);
    }
  }

  if (request.kind==='preview' && compiled.imports.length) {
    return withStagePackage(work, await loadStagePackage(signal,compiled.imports,false,await request.readCatalog?.()));
  }
  return work;
}
