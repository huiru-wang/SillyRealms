import type {LifecycleHooks,PluginProvider,RunDataReader,RunDataAPI,HookEvents,PluginDataAPI} from './runtime.js';

type Assert<T extends true>=T;
type Context<K extends keyof LifecycleHooks>=Parameters<NonNullable<LifecycleHooks[K]>>[1];
type Phase<K extends 'variables'|'context'>=Parameters<NonNullable<PluginProvider[K]>>[1];
type Temporary<K extends 'variables'|'context'>=Extract<Phase<K>,{mode:'execute'}>['runData'];
export type PermissionChecks=[
  Assert<Extract<Context<'Stop'>,{sessionId:string}>['events'] extends HookEvents?true:false>,
  Assert<'agent' extends keyof Context<'Stop'>?false:true>,
  Assert<Context<keyof LifecycleHooks> extends {pluginData:PluginDataAPI;runData:RunDataAPI}?true:false>,
  Assert<'agent' extends keyof Context<'run.completed'>?true:false>,
  Assert<Context<'run.completed'>['runData'] extends RunDataAPI?true:false>,
  Assert<Extract<Phase<'variables'>,{mode:'run'}>['runData'] extends RunDataAPI?true:false>,
  Assert<Temporary<'variables'> extends RunDataReader?true:false>,
  Assert<Extract<keyof Temporary<'variables'>,'set'|'delete'> extends never?true:false>,
  Assert<Extract<keyof Temporary<'context'>,'set'|'delete'> extends never?true:false>
];
