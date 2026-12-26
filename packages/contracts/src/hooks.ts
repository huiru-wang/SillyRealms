export type RunUsage=Readonly<{inputTokens:number;outputTokens:number;cacheReadTokens:number;cacheWriteTokens:number;totalTokens:number;complete:boolean}>;
import type {RunDataRow,PluginDataAPI} from './plugin.js';
import type {Json,JsonObject} from './stage.js';
export type ScriptSignal=Readonly<{aborted:boolean;throwIfAborted():void}>;
export interface HookEvents {
  emit(input: {event:string;data:JsonObject}): Promise<void>
}
export type HookSession =
  | Readonly<{sessionId:string;events:HookEvents}>
  | Readonly<{sessionId?:undefined;events?:undefined}>
type HookStorage = Readonly<{pluginData:PluginDataAPI;runData:RunDataAPI}>
export type HookContext<S=ScriptSignal> = Readonly<{signal:S}> & HookSession & HookStorage
type Execution = Readonly<{
  executionId: string
  timestamp: number
  agentId: string
  sessionId?: string
  threadId?: string
}>
type Formal = Execution & { mode: 'run', sessionId: string, threadId: string }
type Committed = Formal & { runId: string }
type Step = Committed | (Execution & { mode: 'execute' })
type ModelStep = Step & {
  requestIndex: number
  phase: 'initial' | 'continuation' | 'compaction'
  modelId: string
}
type ToolStep = Step & {
  requestIndex: number
  toolRef: { provider: string, name: string }
  toolCallId: string
}
type RangeInfo = {
  coveredThroughEntryId: string | null
  firstKeptEntryId: string | null
  retainedInputEntryId?: string
}
export interface RunDataReader {
  get(query:{key:string;runId:string}):Promise<RunDataRow|null>;
  page(query:{key:string;cursor?:string;limit?:number}):Promise<{items:readonly (RunDataRow & {runId:string})[];cursor?:string}>;
}
export interface RunDataAPI extends RunDataReader {
  get(query:{key:string;runId?:string}):Promise<RunDataRow|null>;
  set(query:{key:string;value:Json;version?:number}):Promise<RunDataRow>;
  delete(query:{key:string;version?:number}):Promise<{deleted:boolean}>;
}
export type RunCompletedInput=Readonly<Committed & {userText:string;assistantText:string}>;
export type RunCompletedContext=HookStorage & Readonly<{
  sessionId:string;signal:ScriptSignal;events:HookEvents;
  agent:{complete(input:{instruction:string}):Promise<{text:string;finishReason:'stop';usage:RunUsage}>};
}>;
export type HookInputs = {
  'run.completed':RunCompletedInput
  UserPromptSubmit: Formal & { input: string }
  RunAccepted: Committed & {
    contextIds: readonly string[], userEntryId: string, tipEntryId: string
  }
  MessageCommitted: Committed & { entryId: string } & (
    | { role: 'user', status: 'complete' }
    | { role: 'assistant', status: 'complete' | 'partial' }
    | { role: 'toolResult', status: 'success' | 'failed' | 'interrupted' }
  )
  PreCompact: Step & RangeInfo & {
    trigger: 'initial' | 'continuation'
    budget: { estimatedInput: number, inputLimit: number, fixedTokens: number }
  }
  PostCompact: Step & RangeInfo & (
    | { persisted: true, entryId: string }
    | { persisted: false, entryId: null }
  )
  PreModelRequest: ModelStep
  PostModelRequest: ModelStep & {
    status: 'success' | 'failed' | 'cancelled', usage?: RunUsage, errorCode?: string
  }
  PreToolUse: ToolStep & { arguments: JsonObject }
  PostToolUse: ToolStep & {
    status: 'success' | 'failed' | 'interrupted', summary?: string, errorCode?: string
  }
  Interrupt: Committed
  Stop: Committed & {
    throughEntryId: string, throughSeq: number, usage: RunUsage
    versions: Readonly<Record<string, string | number>>
  } & (
    | { status: 'completed', stopReason: null }
    | { status: 'stopped', stopReason: string }
  )
}
export type NotificationHooks<C> = {
  [K in Exclude<keyof HookInputs,'run.completed'>]?: (input:Readonly<HookInputs[K]>,ctx:C)=>unknown
}
export type LifecycleHooks<S=ScriptSignal,C extends HookContext<S>=HookContext<S>> = NotificationHooks<C> & {
  'run.completed'?: (input:RunCompletedInput,ctx:RunCompletedContext)=>unknown
}
