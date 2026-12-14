import type { MessageRule } from '../../../../../packages/sr-sdk/src/story-types.js';
import type { StageExtension, MountedExtension } from '@sillyrealms/sdk/stage-ui';
import type { CompiledComponents, ComponentSource } from '@sillyrealms/ui-compiler';
import {api} from '../../api.ts';
import {isStageImport} from '@sillyrealms/ui-compiler/stage-package';

export type StagePackage = CompiledComponents & {messageRules?: MessageRule[]};
type Package = {rules: MessageRule[]; packageId:string;instance:string;exports:string[];items:ComponentSource[];extensions:StageExtension[]};
export async function readComponentCatalog(signal?:AbortSignal) {
  const response = await api<{plugins:Package[]}>('v1/plugins/stage-components',{signal});
  if (!Array.isArray(response?.plugins) || response.plugins.some(p=>typeof p?.instance!=='string' || !p.instance || typeof p.packageId!=='string' ||
    ![p.exports,p.items,p.extensions,p.rules].every(Array.isArray) || p.exports.some(id=>typeof id!=='string'))) throw Error('INVALID_RESPONSE');
  return response.plugins;
}

const cache = new Map<string,Promise<CompiledComponents>>();
async function compile(pkg:Package,entry:string) {
  const key = JSON.stringify([pkg.packageId,pkg.instance,entry]);
  let result = cache.get(key);
  if (!result) {
    result = import('@sillyrealms/ui-compiler').then(c=>c.compileComponents(pkg.items,false,[entry]));
    cache.set(key,result);
    if (cache.size>64) cache.delete(cache.keys().next().value!);
    try { if (Object.keys((await result).errors).length) cache.delete(key); }
    catch (error) { cache.delete(key); throw error; }
  }
  return result;
}

export async function loadStagePackage(signal?:AbortSignal, roots:readonly string[]=[], slots=true, catalog?:Package[], worldRuleCount=0):Promise<StagePackage> {
  const plugins = catalog ?? await readComponentCatalog(signal);
  const packages = new Map(plugins.map(pkg=>[pkg.packageId,pkg]));
  const pluginOwners:Record<string,string> = {};
  const extensions:MountedExtension[] = [];
  const instances:Record<string,string> = {};
  const messageRules: MessageRule[] = [];
  const library:StagePackage = {code:{},errors:{},pluginOwners,extensions,instances,messageRules};
  const graph=new Map<string,string[]>();
  const needed = new Set(roots);
  if (slots) for (const pkg of [...plugins].sort((a,b)=>a.packageId < b.packageId ? -1 : a.packageId > b.packageId ? 1 : 0)) {
    // Rule-only packages must also participate in catalog invalidation.
    if (pkg.rules.length) instances[pkg.packageId] = pkg.instance;
    for (const rule of pkg.rules) {
      if (worldRuleCount + messageRules.length >= 100) {
        console.warn('stage.messageRules.limit', pkg.packageId, rule.id);
        break;
      }
      const id = JSON.stringify([pkg.packageId, rule.id]);
      if (rule.replacement.type === 'component') {
        const component = pkg.packageId + '/' + rule.replacement.component;
        needed.add(component);
        messageRules.push({...rule, id, replacement: {type: 'component', component}});
      } else {
        messageRules.push({...rule, id});
      }
    }
    for (const item of pkg.extensions) {
      const module = pkg.packageId+'/'+item.component;
      needed.add(module);
      extensions.push({...item,owner:pkg.packageId,module});
    }
  }
  for (const name of needed) {
    signal?.throwIfAborted();
    const sep = name.lastIndexOf('/');
    const owner = name.slice(0,sep), entry = name.slice(sep+1);
    const pkg = packages.get(owner);
    if (!pkg?.exports.includes(entry)) { library.errors[name]='插件没有公开组件：'+name; continue; }
    const compiled = await compile(pkg,entry);
    instances[owner]=pkg.instance;
    for (const [id,deps] of Object.entries(compiled.dependencies ?? {}))
      graph.set(owner+'/'+id,deps.map(d=>isStageImport(d)?d:owner+'/'+d));
    for (const [id,code] of Object.entries(compiled.code)) {
      library.code[owner+'/'+id]=code;
      pluginOwners[owner+'/'+id]=owner;
    }
    for (const [id,error] of Object.entries(compiled.errors)) {
      library.errors[owner+'/'+id]=error;
      pluginOwners[owner+'/'+id]=owner;
    }
    for (const dependency of compiled.imports ?? []) needed.add(dependency);
  }
  signal?.throwIfAborted();
  const active=new Set<string>(), visited=new Set<string>();
  function check(id:string) {
    if (active.has(id)) { library.errors[id]='组件循环依赖：'+[...active,id].join(' → '); return; }
    if (visited.has(id)) return;
    active.add(id);
    for (const dependency of graph.get(id) ?? []) check(dependency);
    active.delete(id);
    visited.add(id);
  }
  for (const id of graph.keys()) check(id);
  return library;
}

export function withStagePackage(work: CompiledComponents, library: CompiledComponents): CompiledComponents {
  return {...work,...library,pluginOwners:{...work.pluginOwners,...library.pluginOwners},code:{...work.code,...library.code},errors:{...work.errors,...library.errors}};
}
