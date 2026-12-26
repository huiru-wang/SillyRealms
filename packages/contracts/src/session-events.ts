import {z} from 'zod';
import {pluginIdPattern,worldProviderId} from './plugin.js';
import type {Json,JsonObject} from './stage.js';
import type {ImageResult,TtsResult} from './media.js';
export type ThreadTarget = { threadId?: string }
export type PageQuery = { cursor?: string, limit?: number }
export type ThreadRef = { id: string }
export type Message = { id: string, content: string, timestamp: number } & (
  | { role: 'user', status: 'complete' }
  | { role: 'assistant', status: 'streaming' | 'complete' | 'partial', reasoning_content?: string }
)
export type ToolView = {
  assistantEntryId: string, toolCallId: string, assistantSeq: number
  order: number, afterMessageId: string, label: string, summary: string
} & ({ status: 'running' } | {
  status: 'success' | 'failed' | 'interrupted', resultEntryId: string
})
export type BudgetFailure = {
  phase: 'initial' | 'continuation', kind: 'fixed' | 'boundary' | 'summary'
  excessTokens: number, estimatedInput: number, inputLimit: number, fixedTokens: number
  nodes: readonly { name: string, tokens: number }[]
}
export type ThreadUsage = RunUsage & {
  latestRunUsage: RunUsage | null
  latestContext?: {
    inputTokens: number | null, maxContextTokens: number, maxOutputTokens: number
    // Older checkpoints only stored the input count and model limits.
    outputTokens?: number | null, cacheReadTokens?: number | null
    cacheWriteTokens?: number | null, totalTokens?: number | null
  } | null
  budgetFailure?: BudgetFailure
}
export type RunView = {
  id: string, threadId: string, agentId: string, createdAt: number
  messages: readonly Message[], tools: readonly ToolView[], usage: RunUsage
  budgetFailure?: BudgetFailure
} & (
  | { status: 'running' | 'stopping', stopReason: null, finishedAt: null }
  | { status: 'completed', stopReason: null, finishedAt: number }
  | { status: 'stopped', stopReason: string, finishedAt: number }
)
export type RunPage = {
  items: readonly RunView[], nextCursor: string | null, hasMore: boolean
  tipEntryId: string | null, activeRunId: string | null
}
export type RunDeletion = {
  threadId: string, deletedRunId: string, latestRunId: string | null, tipEntryId: string | null
}
export type RunDeleted = RunDeletion & { sessionId: string, timestamp: number }
export type RunDataKey = ThreadTarget & { runId: string, key: string }
export type RunDataRow = { key: string, value: Json, version: number }
export type RunUsage = {
  inputTokens: number, outputTokens: number, totalTokens: number
  cacheReadTokens: number, cacheWriteTokens: number, complete: boolean
}
export type ThreadEvent = { sessionId: string, threadId: string }
export type RunEvent = ThreadEvent & {
  runId: string, timestamp: number, provider: string | null, model: string | null
}
export type Saved = RunEvent & { savedMessageIds: readonly string[], tipEntryId: string }
export type Delta = {
  messageId: string, offset: number, reasoningOffset?: number
  status: 'streaming' | 'complete' | 'partial'
  messages: readonly [{
    role: 'assistant'
    delta: { content: string, reasoning_content?: string }
    snapshot?: { content: string, reasoning_content?: string }
  }]
}
export type MediaBase = {
  sessionId: string, invocationId: string, ownerKind: 'world' | 'plugin'
  ownerId: string, componentId: string, seq: number, timestamp: number
}
export type MediaEvents<Op extends 'image' | 'tts', Result> = {
  [E in `${Op}.created`]: MediaBase
} & {
  [E in `${Op}.persisted`]: MediaBase & { assets: readonly string[] }
} & {
  [E in `${Op}.completed`]: MediaBase & { result: Result }
} & {
  [E in `${Op}.stopped`]: MediaBase & { reason: string, code: string }
}
export type MediaEventData = MediaEvents<'image', Omit<ImageResult['result'],'details'>> & MediaEvents<'tts', TtsResult['result']>
export type SessionEventData = {
  'session.created': {
    sessionId: string, timestamp: number, tipEntryId: string
    opening: { threadId: 'main', runId: string, message: Extract<Message, {role:'assistant'}> }
  }
  'session.configuration.updated': { sessionId: string }
  'thread.created': ThreadEvent
  'thread.deleted': ThreadEvent
  'run.deleted': RunDeleted
  'run.created': RunEvent & {
    tipEntryId: string, messages: readonly [Extract<Message, {role:'user'}>]
  }
  'run.summarizing': RunEvent
  'run.summarized': RunEvent & { entryId: string }
  'run.delta': RunEvent & Delta
  'run.tool': RunEvent & { tool: ToolView }
  'run.usage': RunEvent & { usage: RunUsage }
  'run.completed': Saved
  'run.stopped': Saved & { stop_reason: string }
  'storage.error': ThreadEvent & { runId: string, errorCode: string }
  'state.changed': { scope: 'global' | 'session', path: string, value: Json }
}
export type PlatformEvent<K extends keyof SessionEventData = keyof SessionEventData> = {
  [N in K]: Readonly<{ provider:'platform', event:N, data:Readonly<SessionEventData[N]> }>
}[K]
export {worldProviderId};
export type ProviderId = `${string}/${string}`
export type MediaEvent<K extends keyof MediaEventData = keyof MediaEventData> = {
  [N in K]: Readonly<{provider:ProviderId;event:N;data:Readonly<MediaEventData[N]>}>
}[K]
export type HookEvent<K extends string = string> = Readonly<{
  provider:ProviderId
  event:K
  data:Readonly<{sessionId:string;threadId?:string|undefined;runId?:string|undefined;timestamp:number;payload:JsonObject}>
}>
export type ProviderEvent<K extends string = string> = HookEvent<K> | MediaEvent<Extract<keyof MediaEventData,K>>
export type SessionEvent<K extends string = string> = PlatformEvent<Extract<keyof SessionEventData,K>> | ProviderEvent<K>

const key=z.string().min(1),count=z.int().nonnegative();
export const eventName=z.string().regex(/^[a-z][a-z0-9_-]*(\.[a-z][a-z0-9_-]*)*$/);
export const eventProvider=z.custom<ProviderId>(v=>typeof v==='string'&&pluginIdPattern.test(v));
const pluginId=z.string().regex(pluginIdPattern);
const provider=z.union([z.literal('platform'),eventProvider]);
export const eventEnvelope=z.strictObject({provider,event:eventName,data:z.unknown()});
const names=z.array(eventName).nonempty();
export const eventFilter=z.strictObject({provider:provider.optional(),events:names.optional()});
const payload=z.record(z.string(),z.json());
export const hookEmission=z.strictObject({event:eventName,data:payload});
const providerData=z.strictObject({sessionId:key,threadId:key.optional(),runId:key.optional(),timestamp:count,payload})
  .refine(v=>v.runId===undefined||v.threadId!==undefined);

const thread=z.strictObject({sessionId:key,threadId:key});
const run=thread.extend({runId:key,timestamp:count,provider:key.nullable(),model:key.nullable()});
const saved=run.extend({savedMessageIds:z.array(key),tipEntryId:key});
const message=z.strictObject({id:key,timestamp:count,content:z.string(),role:z.literal('user'),status:z.literal('complete')});
const fields=z.strictObject({content:z.string(),reasoning_content:z.string().optional()});
const tool=z.strictObject({assistantEntryId:key,toolCallId:key,assistantSeq:count,order:count,afterMessageId:key,label:z.string(),summary:z.string()});
const schemas={
  'session.created':z.strictObject({sessionId:key,timestamp:count,tipEntryId:key,opening:z.strictObject({threadId:z.literal('main'),runId:key,
    message:message.extend({role:z.literal('assistant')})})}),
  'session.configuration.updated':z.strictObject({sessionId:key}),
  'thread.created':thread,'thread.deleted':thread,
  'run.deleted':thread.extend({deletedRunId:key,latestRunId:key.nullable(),tipEntryId:key.nullable(),timestamp:count}),
  'run.created':run.extend({tipEntryId:key,messages:z.tuple([message])}),
  'run.summarizing':run,'run.summarized':run.extend({entryId:key}),
  'run.delta':run.extend({messageId:key,offset:count,reasoningOffset:count.optional(),status:z.enum(['streaming','complete','partial']),
    messages:z.tuple([z.strictObject({role:z.literal('assistant'),delta:fields,snapshot:fields.optional()})])})
    .refine(e=>e.messages[0].delta.reasoning_content===undefined||e.reasoningOffset!==undefined),
  'run.tool':run.extend({tool:z.union([tool.extend({status:z.literal('running')}),
    tool.extend({status:z.enum(['success','failed','interrupted']),resultEntryId:key})])}),
  'run.usage':run.extend({usage:z.strictObject({inputTokens:count,outputTokens:count,totalTokens:count,cacheReadTokens:count,cacheWriteTokens:count,complete:z.boolean()})}),
  'run.completed':saved,'run.stopped':saved.extend({stop_reason:key}),
  'storage.error':thread.extend({runId:key,errorCode:key}),
  'state.changed':z.strictObject({scope:z.enum(['global','session']),path:key,value:z.json()}),
};
const mediaBase=z.strictObject({sessionId:key,invocationId:key,ownerKind:z.enum(['world','plugin']),ownerId:key,componentId:key,seq:count,timestamp:count});
const phases={
  created:mediaBase,persisted:mediaBase.extend({assets:z.array(key).nonempty()}),
  stopped:mediaBase.extend({reason:key,code:key}),
  image:mediaBase.extend({result:z.strictObject({images:z.array(key).nonempty(),text:z.string().optional()})}),
  tts:mediaBase.extend({result:z.strictObject({audio:key})}),
};
export function mediaEvent(event:string,raw:unknown):MediaEvent {
  const match=/^(tts|image)\.(created|persisted|completed|stopped)$/.exec(event);
  if(!match)throw Error('UNKNOWN_EVENT');
  const phase=match[2]==='completed'?match[1]:match[2];
  const data=phases[phase as keyof typeof phases].parse(raw);
  const provider=data.ownerKind==='world'?worldProviderId:pluginId.parse(data.ownerId);
  return {provider,event,data} as MediaEvent;
}
export function readPlatformEvent(event:string,raw:unknown,sessionId:string):PlatformEvent {
  if(!Object.hasOwn(schemas,event))throw Error('UNKNOWN_EVENT');
  const data=schemas[event as keyof typeof schemas].parse(raw);
  if('sessionId' in data&&data.sessionId!==sessionId)throw Error('EVENT_TARGET');
  return {provider:'platform',event,data} as PlatformEvent;
}
export function readSessionEvent(raw:unknown,sessionId:string):SessionEvent {
  const {provider,event,data}=eventEnvelope.parse(raw);
  if(provider==='platform')return readPlatformEvent(event,data,sessionId);
  // Only a host-issued media notice carries an invocation ID outside the payload.
  if(data&&typeof data==='object'&&Object.hasOwn(data,'invocationId')){
    const media=mediaEvent(event,data);
    if(media.provider!==provider)throw Error('EVENT_OWNER');
    if(media.data.sessionId!==sessionId)throw Error('EVENT_TARGET');
    return media;
  }
  const value=providerData.parse(data);
  if(value.sessionId!==sessionId)throw Error('EVENT_TARGET');
  return {provider,event,data:value};
}
