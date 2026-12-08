import * as esbuild from 'esbuild-wasm';
import wasm from 'esbuild-wasm/esbuild.wasm?url';
import {compileGraph, inspectModule, type ComponentSource} from './modules';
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

export type CompiledComponents = {dependencies?:Record<string,string[]>;imports?:string[]; npmUsers?:string[]; npmBundle?:string; instances?:Record<string,string>; extensions?:import('../../sr-sdk/src/stage-ui').MountedExtension[];code:Record<string,string>; errors:Record<string,string>; pluginOwners?: Record<string,string>};
/** An unused or message-only module must not break the stage. */
export async function compileComponents(sources:ComponentSource[], worldStage = false, entries?: readonly string[]) {
  return compileGraph(sources,entries,worldStage,transform);
}
