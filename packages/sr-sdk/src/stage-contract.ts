import type { ToolView } from './tool-contract.js';
import type {ImageEventData, ImageStages} from './image-contract.ts';
import type {TtsEventData,TtsStages} from './tts-contract.ts';
import type { AgentEventData, AgentStages, AgentThinkingLevel } from './agent-contract.ts';

export type Value = null | boolean | number | string | Value[] | { [k: string]: Value };
export type Scope = 'global' | 'session' | 'run';
export type Target = { scope: 'global' | 'session' } | { scope: 'run'; runId?: string };
export type ReadOptions = { signal?: AbortSignal };
export type Field = { path: string; value?: Value };
export type Write = { path: string; value: Value };
export type WriteResult = {
  scope: Scope;
  path: string;
  success: boolean;
  errorCode: string | null;
  stateScope?: Scope;
  statePath?: string;
  rulePath?: string;
};
export type ReadStatus = { loading: boolean; error: Error | null };
export type StopReason =
  | 'cancelled'
  | 'server_shutdown'
  | 'provider_aborted'
  | 'provider_error'
  | 'provider_context_window_exceeded'
  | 'model_not_found'
  | 'model_capability_unsupported'
  | 'credential_not_configured'
  | 'credential_unavailable'
  | 'context_budget_exceeded'
  | 'invalid_context'
  | 'output_limit_reached'
  | 'output_incomplete'
  | 'model_output_invalid'
  | 'summary_capacity_exceeded'
  | 'summary_failed'
  | 'message_persist_failed'
  | 'tip_conflict'
  | 'session_deleted'
  | 'internal_error';
export type Message = { id: string; content: string; timestamp: number } & (
  | { role: 'user'; status: 'complete' }
  | {
      role: 'assistant';
      reasoning_content?: string;
      status: 'complete' | 'partial' | 'streaming';
    }
);
export type RunUsage = {
  knownUsage: {
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
  };
  recordedRequestCount: number;
  unknownUsageRequestCount: number;
};
export type BudgetFailure = {
  kind: 'fixed' | 'boundary' | 'summary'; estimatedInput: number; inputLimit: number; fixedTokens: number;
  nodes: { name: string; tokens: number }[];
};
export type Run = {
  budgetFailure?: BudgetFailure;
  hasRunState: boolean;
  id: string;
  createdAt: number;
  messages: readonly Message[];
  tools: readonly ToolView[];
  usage: RunUsage;
} & (
  | { status: 'running' | 'stopping'; stopReason: null; finishedAt: null }
  | { status: 'completed'; stopReason: null; finishedAt: number }
  | { status: 'stopped'; stopReason: StopReason; finishedAt: number }
);
export type RunQuery = { limit?: 1 | 2 | 3 | 4 | 5; cursor?: string };
export type RunPage = {
  items: readonly Run[];
  hasMore: boolean;
  nextCursor: string | null;
  activeRunId: string | null;
  tipEntryId: string | null;
};

export type StageResourceGroup = {
  type: string;
  items: readonly { id: string; asset: string }[];
};
export type WorldView = {
  resources: readonly StageResourceGroup[];
  id: string;
  name: string;
  characters: readonly { id: string; name: string; avatar?: string }[];
};

export type SessionStatus = 'unknown' | 'idle' | 'generating';
export type SetDraftResult =
  | { ok: true }
  | { ok: false; reason: 'draft_too_long' | 'session_closed' };
export type NarrativePresetInfo = {
  readonly id: string;
  readonly source: string | null;
  readonly type: 'narrative';
  readonly name: string;
  readonly description: string | null;
  readonly revision: number;
};

export type StageSessionConfig = {
  readonly narrativePresetId: string;
  readonly narrativePreset: NarrativePresetInfo;
  readonly apiModelConfigId: string | null;
  readonly thinkingLevel: AgentThinkingLevel | null;
  readonly fontSize: number;
};

export type SessionView = {
  /** Latest saved selection for this session. Unavailable while disconnected or awaiting a fresh read. */
  readonly runtimeConfig: StageSessionConfig | null;
  readonly status: SessionStatus;
  readonly latestRunId: string | null;
  send(text: string): Promise<Accepted>;
  setDraft(text: string): Promise<SetDraftResult>;
  /** Offer a prediction for this turn. It reappears on an empty draft until withdrawn or replaced. */
  offerComposerPrediction(text: string): () => void;
  readonly runs: {
    query(params?: RunQuery, options?: ReadOptions): Promise<RunPage>;
    get(runId: string, options?: ReadOptions): Promise<Run>;
  };
  readonly events: {
    subscribe<K extends string>(types: readonly [K, ...K[]], listener: (event: StageEvent<K>) => void): () => void;
  };
};

type Execution = {
  runId: string;
  sessionId: string;
  provider: string | null;
  model: string | null;
  timestamp: number;
};
type Saved = Execution & { savedMessageIds: readonly string[]; tipEntryId: string | null };
type Output = {
  role: 'assistant';
  delta: { content: string; reasoning_content?: string };
  snapshot?: { content: string; reasoning_content?: string };
};
type SourceMessage = { sessionId: string; runId: string; messageId: string };
export type SessionEventData = {
  'session.created': {
    sessionId: string;
    tipEntryId: string;
    timestamp: number;
    opening: { runId: string; message: Message };
  };
  'session.configuration.updated': { sessionId: string };
  'world.updated': { sessionId: string; worldId: string; version: string; revision: number; timestamp: number };
  'run.created': Execution & {
    messages: readonly [Extract<Message, { role: 'user' }>];
    tipEntryId: string | null;
  };
  'run.summarizing': Execution;
  'run.summarized': Execution & { entryId: string };
  'run.tool': Execution & { tool: ToolView };
  'run.delta': Execution & { messageId: string; offset: number; reasoningOffset?: number; status: 'streaming' | 'complete' | 'partial'; messages: readonly [Output] };
  'run.usage': Execution & { usage: RunUsage };
  'run.completed': Saved;
  'run.stopped': Saved & { stop_reason: StopReason };
  'message.deleted': SourceMessage & { tipEntryId: string | null };
  'state.changed': { runId?: string; scope: Scope; path: string; value: Value };
};
export type StageEvent<K extends string = keyof SessionEventData> = K extends keyof SessionEventData
  ? { event: K; data: SessionEventData[K] }
  : K extends `${string}.image.${infer Phase extends keyof ImageStages}`
    ? {event:K; data:ImageEventData<Phase>}
  : K extends `${string}.tts.${infer Phase extends keyof TtsStages}`
    ? {event:K; data:TtsEventData<Phase>}
  : K extends `${string}.run.${infer Phase extends keyof AgentStages}`
    ? { event: K; data: AgentEventData<Phase> }
  : K extends `plugin:${string}`
    ? {event: K extends 'plugin:*' ? `plugin:${string}` : K; data:{pluginId:string;sessionId:string;runId:string;timestamp:number;name:string;payload:Value}}
    : { event: K; data: unknown };

export type WireEvent = { event: string; data: Record<string, unknown> };
export type Accepted = {
  runId: string;
  userEntryId: string;
  userMessage: Extract<Message, { role: 'user' }>;
  tipEntryId: string | null;
};
export type Command = <T>(method: string, input: object, signal?: AbortSignal) => Promise<T>;

export type PluginDataGroup = {scope: string; scopeId: string};
export type PluginDataAddress = PluginDataGroup & {key: string};
export type PluginDataMatch = {id: string; version: number};
export type PluginDataRow = PluginDataAddress & PluginDataMatch & {
  value: Value; sort: number; createdAt: number; updatedAt: number;
};
export type PluginDataList = PluginDataGroup & {cursor?: string; limit?: number};
export type PluginDataPage = {items: PluginDataRow[]; nextCursor: string | null};
export type PluginDataDelete = PluginDataAddress & {ifMatch?: PluginDataMatch};
export type PluginDataSet = PluginDataDelete & {value: Value; sort?: number};
export type PluginView = {
  readonly data: {
    get(input: PluginDataAddress): Promise<PluginDataRow | null>;
    list(input: PluginDataList): Promise<PluginDataPage>;
    set(input: PluginDataSet): Promise<PluginDataRow>;
    delete(input: PluginDataDelete): Promise<void>;
  };
};
