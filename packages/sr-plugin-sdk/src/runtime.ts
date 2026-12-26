import type {Json,JsonObject} from '@sillyrealms/contracts/stage';
import type {RuntimeConfig} from '@sillyrealms/contracts/session';
export type {HookContext,HookEvents,HookSession,LifecycleHooks} from '@sillyrealms/contracts/hooks';
import type {LifecycleHooks,ScriptSignal} from '@sillyrealms/contracts/hooks';
import type {PluginDataAPI,RunDataRow,ToolRef} from '@sillyrealms/contracts/plugin';

export type ScriptScope=Readonly<{
  providerId:string;executionId:string;mode:'run'|'execute';input:string;
  target?:{threadId:string;throughEntryId:string|null};
  definition:{id:string;name:string;providers:readonly string[];tools:readonly ToolRef[]};
  model:{id:string;contextWindow:number;maxTokens:number;reasoning:boolean};
}>;
export type Visible={runId:string;entryId:string;role:'assistant'|'user';content:string;timestamp:number};
export interface PluginHistory {
  recent(turns:number):Promise<readonly Visible[]>;
  run(id:string):Promise<{status:string;stopReason:string|null;messages:readonly Visible[]}>;
  page(query:{view:'effective'|'full';cursor?:string;limit?:number}):Promise<{items:readonly JsonObject[];cursor?:string;summary?:JsonObject}>;
}
export type ContextContribution=Readonly<{content:string;retention:'temporary'|'history';ext_data?:JsonObject}>;
type ReadData=Pick<PluginDataAPI,'get'|'list'>;
type BaseCtx=Readonly<{sessionId:string;runtimeConfig:RuntimeConfig;signal:ScriptSignal;history?:PluginHistory;pluginData:ReadData}>;
export type {RunDataRow,PluginDataAPI};
export type {RunUsage,RunDataAPI,RunDataReader,RunCompletedInput,RunCompletedContext} from '@sillyrealms/contracts/hooks';
import type {RunDataAPI,RunDataReader} from '@sillyrealms/contracts/hooks';
export type ProviderCtx=BaseCtx & (
  | Readonly<{mode:'run';runData:RunDataAPI}> | Readonly<{mode:'execute';runData:RunDataReader}>);
export type ContextCtx=ProviderCtx;
export type ToolCtx=Omit<BaseCtx,'pluginData'> & (
  | Readonly<{mode:'run';pluginData:PluginDataAPI}> | Readonly<{mode:'execute';pluginData:ReadData}>);
export type ToolResult=Readonly<{text:string;data?:JsonObject;summary?:string;references?:readonly {source:string;ref_id:string}[]}>;
type Result<T>=T|Promise<T>;
export type PluginTool=(args:JsonObject,scope:ScriptScope,ctx:ToolCtx)=>Result<ToolResult>;
export type PluginProvider={
  variables?(scope:ScriptScope,ctx:ProviderCtx):Result<JsonObject>;
  context?(scope:ScriptScope,ctx:ContextCtx):Result<readonly ContextContribution[]>;
  tools?:Readonly<Record<string,PluginTool>>;
};
export type PluginEntry={provider?:PluginProvider;hooks?:LifecycleHooks};

export type SkillContext=Readonly<{
  signal:ScriptSignal;
  resources:{readText(path:string):Promise<string>;readBytes(path:string):Promise<string>};
}>;
export type SkillScript<Input extends JsonObject=JsonObject,Output extends Json=Json>={
  run(input:Readonly<Input>,ctx:SkillContext):Output|Promise<Output>;
};
