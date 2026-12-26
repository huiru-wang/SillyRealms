import {z} from 'zod';
import type {RuntimeConfig} from '@sillyrealms/contracts/session';
import type {JsonObject} from '@sillyrealms/contracts/stage';

import {id,thinkingLevel} from '@sillyrealms/contracts/agent-ui';
import {runtimeConfig,uiChange} from '@sillyrealms/contracts/session';
export {id} from '@sillyrealms/contracts/agent-ui';
const thinking=thinkingLevel.nullable();
const size=z.int().min(13).max(21);
const title=z.string().trim().min(1).nullable();

export function freeze<T>(value:T):T {
  if(value && typeof value==='object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for(const child of Object.values(value)) freeze(child);
  }
  return value;
}
export function assertData(value:unknown,seen=new Set<object>()) {
  if(value===null||typeof value==='boolean'||typeof value==='string'||Number.isFinite(value)) return;
  if(typeof value!=='object'||seen.has(value)||
    !(Array.isArray(value)||[Object.prototype,null].includes(Object.getPrototypeOf(value)))) throw Error('INVALID_DATA');
  seen.add(value);
  for(const key of Object.keys(value)) {
    const desc=Object.getOwnPropertyDescriptor(value,key)!;
    if(!('value' in desc)||['prototype','constructor','__proto__'].includes(key)) throw Error('INVALID_DATA');
    assertData(desc.value,seen);
  }
  seen.delete(value);
}
const values=runtimeConfig.omit({ui:true}).extend({thinkingLevel:thinking.default(null),fontSize:size.default(16)});
const stored=runtimeConfig.extend({
  observationEnabled:z.boolean().default(false),
  storyAfterExpanded:z.boolean().default(true),
  storyRunAsideExpanded:z.boolean().default(false),
});
function validate<T>(schema:z.ZodType<T>,raw:unknown):T {
  try {assertData(raw);return freeze(schema.parse(raw));}
  catch{throw Error('INVALID_SESSION_CONFIG');}
}
export const parse=(raw:unknown):RuntimeConfig=>validate(runtimeConfig,raw);
export function readConfig(raw:unknown){
  const {observationEnabled,storyAfterExpanded,storyRunAsideExpanded,...runtimeConfig}=validate(stored,raw);
  return {runtimeConfig,observationEnabled,storyAfterExpanded,storyRunAsideExpanded};
}
export const createInput=z.strictObject({id,title:title.optional(),runtimeConfig:values});
export const change=z.union([
  z.strictObject({agentId:id,expectedAgentId:id}),
  z.strictObject({apiModelConfigId:id,expectedModelConfigId:id.nullable()}),
  z.strictObject({onlyIfModelUnset:z.literal(true)}),
  z.strictObject({thinkingLevel:thinking,expectedModelConfigId:id}),
  z.strictObject({ui:uiChange}),
  z.strictObject({observationEnabled:z.boolean()}),
  z.strictObject({storyAfterExpanded:z.boolean()}),
  z.strictObject({storyRunAsideExpanded:z.boolean()}),
  z.strictObject({fontSize:size}),
  z.strictObject({title}),
]);
export type Patch=z.infer<typeof change>;
export type Create={id:string;title?:string|null;runtimeConfig:Pick<RuntimeConfig,'agentId'|'apiModelConfigId'>
  & Partial<Pick<RuntimeConfig,'thinkingLevel'|'fontSize'>> & {provider:Readonly<Record<string,JsonObject>>}};
