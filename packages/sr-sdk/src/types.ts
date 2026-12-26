import type {Json} from '@sillyrealms/contracts/stage';
import type {RuntimeConfig} from '@sillyrealms/contracts/session';
import type {RunRequest,TemporaryRequest,DirectRequest} from '@sillyrealms/contracts/agent-ui';
import type {ThreadTarget,ThreadRef,PageQuery,RunPage,RunView,RunDeletion,RunDataKey,RunDataRow,SessionEventData,SessionEvent,
  PlatformEvent,ProviderEvent,ProviderId,ThreadUsage} from '@sillyrealms/contracts/session-events';
import type {AgentProgress,TextResult,RunResult} from '@sillyrealms/contracts/stream';
import type {ImageInput,ImageResult,TtsInput,TtsResult,TtsDescription} from '@sillyrealms/contracts/media';
import type {Locale} from '@sillyrealms/contracts/frame';

export type ReadOptions={signal?:AbortSignal}
export type ImageControls=ReadOptions & {timeoutMs?:number}
export type TtsControls=ReadOptions & {timeoutMs?:number}
export type SetDraftResult = { ok: true } | { ok: false, reason: 'session_closed' | 'draft_too_long' }
export type SessionEventFilter = Readonly<{provider?:string;events?:readonly [string,...string[]]}>
export interface SessionEvents {
  subscribe(listener:(event:SessionEvent)=>void):()=>void
  subscribe<K extends keyof SessionEventData>(
    names:readonly [K,...K[]] | {provider:'platform';events:readonly [K,...K[]]}, listener:(event:PlatformEvent<K>)=>void
  ):()=>void
  subscribe(filter:SessionEventFilter & {provider:'platform'},listener:(event:PlatformEvent)=>void):()=>void
  subscribe<const K extends string>(filter:{provider:ProviderId;events:readonly [K,...K[]]},listener:(event:ProviderEvent<K>)=>void):()=>void
  subscribe(filter:SessionEventFilter & {provider:ProviderId},listener:(event:ProviderEvent)=>void):()=>void
  subscribe<const K extends string>(filter:{provider?:string;events:readonly [K,...K[]]},listener:(event:SessionEvent<K>)=>void):()=>void
  subscribe(filter:SessionEventFilter,listener:(event:SessionEvent)=>void):()=>void
}

/* Each instance belongs to one turn, even when two consecutive turns are visible. */
export type StoryRunAsideProps = Readonly<{
  threadId: 'main'
  runId: string
  status: RunView['status']
  active: boolean
}>

/** Latest main-thread turn. Active marks the selected panel while expanded. */
export type StoryAfterProps = Readonly<{ threadId: 'main' } & (
  | { runId: null, status: null, active: false }
  | { runId: string, status: RunView['status'], active: boolean }
)>

export interface SessionView {
  readonly sessionId: string
  readonly runtimeConfig: RuntimeConfig | null
  readonly effectiveAgentId: string | null
  readonly status: 'unknown' | 'idle' | 'generating'
  readonly latestRunId: string | null
  readonly threads: {
    create(input: ThreadRef, opts?: ReadOptions): Promise<ThreadRef>
    list(q?: PageQuery, opts?: ReadOptions): Promise<{ items: readonly ThreadRef[], nextCursor: string | null }>
    get(id: string, opts?: ReadOptions): Promise<ThreadRef>
    delete(id: string, opts?: ReadOptions): Promise<{ deleted: true }>
  }
  readonly runs: {
    delete(target: {threadId: string}, opts?: ReadOptions): Promise<RunDeletion>
    query(q?: PageQuery & ThreadTarget, opts?: ReadOptions): Promise<RunPage>
    get(runId: string, opts?: ReadOptions & ThreadTarget): Promise<RunView>
  }
  readonly runData: {
    get(k: RunDataKey, opts?: ReadOptions): Promise<RunDataRow | null>
    set(k: RunDataKey & { value: Json, version?: number }, opts?: ReadOptions): Promise<RunDataRow>
    delete(k: RunDataKey & { version?: number }, opts?: ReadOptions): Promise<{ deleted: boolean }>
  }
  readonly events: SessionEvents
  readonly state: StateAPI
  usage(t?: ThreadTarget, opts?: ReadOptions): Promise<ThreadUsage>
  stop(t: ThreadTarget & { runId: string }, opts?: ReadOptions): Promise<void>
  setDraft(text: string): Promise<SetDraftResult>
  offerComposerPrediction(text: string): () => void
}
export type AgentControls<Id extends string | null = string | null> = ReadOptions & {
  timeoutMs?: number, onEvent?(e: AgentProgress<Id>): void
}
export type RunControls = AgentControls<string> & { onAccepted?(runId: string): void }
export interface SRAgent {
  run(req: Omit<RunRequest,'timeoutMs'>, controls?: RunControls): Promise<RunResult>
  execute(req: Omit<TemporaryRequest,'timeoutMs'>, controls?: AgentControls<null>): Promise<TextResult>
  complete(req: Omit<DirectRequest,'timeoutMs'>, controls?: AgentControls): Promise<TextResult>
}
export type CommandText = string | { default: string, translations?: Partial<Record<Locale, string>> }
export type CommandCall = {
  session: SessionView, agent: SRAgent, models: SRModels, capabilities: SRCapabilities
  rawArgs: string, signal: AbortSignal
}
export type SessionCommand={
  id: string, title: CommandText, description?: CommandText
  placeholder?: CommandText, disabledReason?: CommandText, color?: string
  execute(call: CommandCall): void | Promise<void>
}
export type WorldView = {
  id: string, name: string, cover?: string
  characters: readonly { id: string, name: string, avatar?: string }[]
  resources: readonly { type: string, items: readonly { id: string, asset: string }[] }[]
}
type StoredStateTarget = { scope: 'session' | 'global' }
export type RunStateTarget = { scope:'run', threadId?:'main', runId?:string }
export type StateTarget = StoredStateTarget | RunStateTarget
export type StateWriteTarget = StoredStateTarget | (RunStateTarget & {runId:string,expectedVersion:number})
export type RunField = {path:string,value:Json,exists:boolean,runId:string|null,version:number|null}
export type RunWriteResult = {path:string,scope:'run',runId:string,version:number,success:true,errorCode:null,errorMessage:''}
export type Field = { path: string, value?: Json }
export type WriteResult<T extends StateTarget=StateTarget> = T extends RunStateTarget ? RunWriteResult : StoredStateTarget & {
  path: string, success: boolean, errorCode: string | null, errorMessage: string | null
  stateScope?: 'global' | 'session', statePath?: string, rulePath?: string
}
export interface StateAPI {
  query<T extends StateTarget>(t:T, paths?: readonly string[], opts?: ReadOptions): Promise<readonly (T extends RunStateTarget?RunField:Field)[]>
  update<T extends StateWriteTarget>(t:T, updates: readonly { path: string, value: Json }[]): Promise<readonly WriteResult<T>[]>
}
export type ModelConnection = {
  id: string, name: string, providerId: string, modelId: string, taskTags: readonly string[]
}
export interface SRModels {
  list(q?: PageQuery & ReadOptions): Promise<{
    items: readonly ModelConnection[], hasMore: boolean, nextCursor: string | null
  }>
  describe(q: ReadOptions & { modelConfigId: string, operation: 'tts' }): Promise<TtsDescription>
}
export interface SRCapabilities {
  generateImages(input: ImageInput, controls?: ImageControls): Promise<ImageResult>
  tts(input: TtsInput, controls?: TtsControls): Promise<TtsResult>
}
