import * as esbuild from 'esbuild-wasm';
import wasm from 'esbuild-wasm/esbuild.wasm?url';
import {inspectModule, type ComponentSource} from './modules';
import {isStageImport} from './stage-package';
export {inspectModule, moduleGraph} from './modules';
export type {ComponentSource} from './modules';

let init: Promise<void> | undefined;
async function transform(source: string) {
  init ??= esbuild.initialize({wasmURL: wasm, worker: true});
  await init;
  return (await esbuild.transform(source, {loader:'tsx', format:'cjs', jsx:'transform', target:'es2022'})).code;
}

export async function compile(source:string, ids:ReadonlySet<string>=new Set()) {
  inspectModule(source,ids);
  return transform(source);
}

export type CompiledComponents = {imports?:string[]; npmUsers?:string[]; npmBundle?:string; instances?:Record<string,string>; extensions?:import('../../sr-sdk/src/stage-ui').MountedExtension[];code:Record<string,string>; errors:Record<string,string>; pluginOwners?: Record<string,string>};
/** An unused or message-only module must not break the stage. */
export async function compileComponents(sources:ComponentSource[], worldStage = false) {
  const ids = new Set(sources.map(item => item.id));
  if (ids.size !== sources.length) throw Error('组件 ID 重复');
  const code:Record<string,string> = Object.create(null), errors:Record<string,string> = Object.create(null);
  const imports = new Set<string>();
  const npmUsers:string[] = [];
  for (const item of sources) {
    try {
      const npm = worldStage ? new Set<string>() : undefined;
      const dependencies = inspectModule(item.component,ids,npm);
      code[item.id] = await transform(item.component);
      if (npm?.size) npmUsers.push(item.id);
      for (const dependency of dependencies) if (isStageImport(dependency)) imports.add(dependency);
    } catch (error) {
      errors[item.id] = error instanceof Error ? error.message : '组件编译失败';
    }
  }
  return {code, errors, imports: [...imports], ...(npmUsers.length ? { npmUsers } : {})};
}
