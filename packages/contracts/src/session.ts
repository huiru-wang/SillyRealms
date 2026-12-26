import {keyOf,type Directory,type JsonObject} from './stage.js';
import {z} from 'zod';
import {id,thinkingLevel} from './agent-ui.js';
const key=z.strictObject({providerId:id,id});
const choices=z.array(key.extend({enabled:z.boolean()})).refine(rows=>new Set(rows.map(keyOf)).size===rows.length);
export const selection=z.strictObject({components:choices,messageRules:choices});
export type Selection=z.infer<typeof selection>;
export const uiChange=z.discriminatedUnion('op',[
  z.strictObject({op:z.literal('component.enabled'),target:key,enabled:z.boolean()}),
  z.strictObject({op:z.literal('rule.enabled'),target:key,enabled:z.boolean()}),
  z.strictObject({op:z.literal('rules.order'),order:z.array(key)}),
]);
export type UIChange=z.infer<typeof uiChange>;
export type ThinkingLevel = 'off' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'

export type RuntimeConfig = Readonly<{
  ui: Selection
  agentId: string
  apiModelConfigId: string | null
  thinkingLevel: ThinkingLevel | null
  fontSize: number
  provider: Readonly<Partial<Record<string, JsonObject>>>
}>

export const storyExpansion=z.strictObject({storyAfterExpanded:z.boolean(),storyRunAsideExpanded:z.boolean()});
export type StoryExpansion=z.infer<typeof storyExpansion>;

export type Session = Readonly<StoryExpansion & {
  id: string
  title: string | null
  runtimeConfig: RuntimeConfig
  observationEnabled: boolean
  createdAt: number
  updatedAt: number
}>

export type Target = Readonly<{ sessionId: string, runtimeConfig: RuntimeConfig }>
export type SessionBase = Readonly<{
  title: string | null
  sessionId: string
  runtimeConfig: RuntimeConfig
  effectiveAgentId: string | null
  main: Readonly<{
    threadId: 'main'
    tipEntryId: string | null
    latestRunId: string | null
    activeRun: Readonly<{ runId: string, status: 'running' | 'stopping' }> | null
  }>
}>

export type SessionRuntimeView=SessionBase & {ui:Directory};
export type Prepared=SessionRuntimeView & StoryExpansion & {observationEnabled:boolean;uiErrors:{providerId:string;kind:'source'|'style';code:string}[]};
export const runtimeConfig=z.strictObject({ui:selection,agentId:id,apiModelConfigId:id.nullable(),
  thinkingLevel:thinkingLevel.nullable(),fontSize:z.int().min(13).max(21),provider:z.record(id,z.record(z.string(),z.json()))});
