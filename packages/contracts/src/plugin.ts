import type {Json,ComponentDeclaration,SlotDeclaration,MessageRule} from './stage.js';
import type {HookInputs} from './hooks.js';
export const hookNames=['UserPromptSubmit','RunAccepted','MessageCommitted','PreCompact','PostCompact',
  'PreModelRequest','PostModelRequest','PreToolUse','PostToolUse','Interrupt','Stop','run.completed'] as const satisfies readonly (keyof HookInputs)[];
export const pluginSpec="0.1";
export type PluginSource='builtin'|'github'|'local';
export type PluginTranslations=Partial<Record<'zh-CN'|'en'|'ja',{
  name?:string|undefined;
  description?:string|undefined;
  tools?:Record<string,{title:string;description:string}>;
}>>;
export const worldProviderId='sillyrealms/world';
export const pluginIdPattern=/^[a-z0-9][a-z0-9_-]*\/[a-z0-9][a-z0-9_-]*$/;
export type ToolRef={provider:string;name:string};
export type ToolDeclaration={name:string;title:string;description:string;arguments?:Record<string,'string'|'number'|'boolean'>};
export type PluginManifest={
  specVersion:typeof pluginSpec;id:string;name:string;version:string;
  author?:string;description?:string;license?:string;icon?:string;homepage?:string;minHostVersion?:string;
  locales?:Partial<Record<'zh-CN'|'en'|'ja',string>>;
  ui?:{components?:ComponentDeclaration[];slots?:SlotDeclaration[];messageRules?:MessageRule[]};
  settings?:string;agent?:{id:string;path:string};
  runtime?:{entry:'quickjs';path:string;provider?:{variables?:string[];context?:boolean;tools?:ToolDeclaration[]};hooks?:(keyof HookInputs)[]};
};
export type Group={scope:string;scopeId:string};
export type Address=Group & {key:string};
export type Match={id:string;version:number};
export type PluginRow=Address & Match & {value:Json;sort:number;createdAt:number;updatedAt:number};
export interface PluginDataAPI {
  get(k:Address):Promise<PluginRow|null>;
  list(q:Group & {limit?:number;cursor?:string}):Promise<{items:readonly PluginRow[];nextCursor:string|null}>;
  set(v:Address & {value:Json;sort?:number;ifMatch?:Match}):Promise<PluginRow>;
  delete(k:Address & {ifMatch?:Match}):Promise<void>;
}

export type {RunDataRow} from './session-events.js';
