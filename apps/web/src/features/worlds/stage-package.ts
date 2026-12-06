import type { StageExtension, MountedExtension } from '@sillyrealms/sdk/stage-ui';
import type { CompiledComponents, ComponentSource } from '@sillyrealms/ui-compiler';
import { api } from '../../api';
import { createPreviewCompiler } from './preview-compilation-cache';

const compilePackage = createPreviewCompiler(async sources =>
  (await import('@sillyrealms/ui-compiler')).compileComponents(sources));

export async function loadStagePackage(signal?: AbortSignal): Promise<CompiledComponents> {
  const {plugins} = await api<{plugins:{packageId:string;instance:string;items:ComponentSource[];extensions:StageExtension[]}[]}>('v1/plugins/stage-components', {signal});
  function qualify(entries:Record<string,string>, pkg:string) {
    return Object.fromEntries(Object.entries(entries).map(([id,value]) => [pkg+'/'+id,value]));
  }
  const pluginOwners:Record<string,string> = {};
  const extensions:MountedExtension[] = [];
  const instances:Record<string,string> = {};
  const library:CompiledComponents = {code:{},errors:{},pluginOwners,extensions,instances};
  for (const {packageId,instance,items:modules,extensions:declared} of plugins.sort((a,b)=>a.packageId < b.packageId ? -1 : 1)) {
    instances[packageId] = instance;
    for (const item of declared) extensions.push({...item,owner:packageId,module:packageId+'/'+item.component});
    const plugin = await compilePackage(packageId, modules);
    signal?.throwIfAborted();
    const code = qualify(plugin.code, packageId);
    for (const id of Object.keys(code)) pluginOwners[id] = packageId;
    Object.assign(library.code, code);
    Object.assign(library.errors,qualify(plugin.errors,packageId));
  }
  return library;
}

export function withStagePackage(work: CompiledComponents, library: CompiledComponents): CompiledComponents {
  return { ...library, code: { ...work.code, ...library.code }, errors: { ...work.errors, ...library.errors } };
}
