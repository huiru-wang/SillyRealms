import type {CompiledComponents} from '@sillyrealms/ui-compiler';
import {randomId} from '../random-id.ts';

type Binding = {kind:'world'; worldId:string; componentId:string} |
  {kind:'plugin'; packageId:string; instance?:string; componentId:string};

export class ComponentScopes {
  private readonly entries = new Map<string,{key:string; binding:Binding; life:AbortController}>();

  private readonly worldId:string | null;

  constructor(worldId:string | null, lifetime:AbortSignal) {
    this.worldId = worldId;
    lifetime.addEventListener('abort', () => {
      for (const entry of this.entries.values()) entry.life.abort();
      this.entries.clear();
    }, {once:true});
  }

  bind(modules:CompiledComponents, pluginsOnly = false) {
    const keys:Record<string,string> = Object.create(null);
    for (const [id, entry] of this.entries) {
      if (pluginsOnly && entry.binding.kind === 'world') continue;
      const owner = Object.hasOwn(modules.pluginOwners ?? {},id) ? modules.pluginOwners?.[id] : undefined;
      const previousOwner = entry.binding.kind === 'plugin' ? entry.binding.packageId : undefined;
      if (!Object.hasOwn(modules.code,id) || previousOwner !== owner || (entry.binding.kind === 'plugin' &&
        modules.instances?.[entry.binding.packageId] !== entry.binding.instance)) {
        entry.life.abort();
        this.entries.delete(id);
      }
    }
    for (const id of Object.keys(modules.code)) {
      const owner = Object.hasOwn(modules.pluginOwners ?? {},id) ? modules.pluginOwners?.[id] : undefined;
      const instance = owner && modules.instances?.[owner];
      if (!owner && !this.worldId) continue;
      let entry = this.entries.get(id);
      if (!entry) {
        const binding:Binding = owner
          ? {kind:'plugin', packageId:owner, instance, componentId:id.startsWith(owner+'/') ? id.slice(owner.length+1) : id}
          : {kind:'world', worldId:this.worldId!, componentId:id};
        entry = {key:randomId(), binding, life:new AbortController()};
        this.entries.set(id,entry);
      }
      keys[id] = entry.key;
    }
    return keys;
  }

  resolve(key:unknown) {
    for (const entry of this.entries.values()) {
      if (key === entry.key) return {binding:entry.binding, signal:entry.life.signal};
    }
    throw Error('API_NOT_ALLOWED');
  }
}
