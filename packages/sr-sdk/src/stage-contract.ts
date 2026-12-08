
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
export type AssetSource = 'world' | 'stage';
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
  | 'tool_execution_unsupported'
  | 'summary_capacity_exceeded'
  | 'summary_failed'
  | 'message_persist_failed'
  | 'tip_conflict'
  | 'session_deleted'
  | 'internal_error';
export type ToolCall = {
  index: number;
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
};
export type Message = { id: string; content: string; timestamp: number } & (
  | { role: 'user'; status: 'complete' }
  | {
      role: 'assistant';
      status: 'complete' | 'partial';
      reasoning_content?: string;
      tool_calls?: readonly ToolCall[];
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
export type Run = {
  id: string;
  assistantEntryId: string;
  createdAt: number;
  messages: readonly Message[];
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
  stateRoots: Readonly<Record<Scope, readonly string[]>>;
  queryGlobal(paths: readonly string[], options?: ReadOptions): Promise<readonly Field[]>;
  assetUrl(ref: string | null | undefined, source?: AssetSource): string | null;
};

export type PluginRunRecord = { runId: string; dataVersion: number; data: Value };
export type PluginView = {
  readonly kv: {
    get(key: string): Promise<Value | undefined>;
    list(pattern: string): Promise<{ items: { key: string; value: Value }[]; nextCursor: string | null }>;
    set(key: string, value: Value): Promise<void>;
    use<T>(key: string, fallback: T): [T, (next: T) => void];
  };
  readonly runData: {
    getRecord(runId: string): Promise<PluginRunRecord | null>;
  };
};

export type SessionStatus = 'unknown' | 'idle' | 'generating';
export type SetDraftResult =
  | { ok: true }
  | { ok: false; reason: 'assist_active' | 'draft_too_long' | 'session_closed' };
export type SessionView = {
  readonly status: SessionStatus;
  readonly latestRunId: string | null;
  send(text: string): Promise<void>;
  setDraft(text: string): Promise<SetDraftResult>;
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
  assistantEntryId: string;
  sessionId: string;
  provider: string | null;
  model: string | null;
  timestamp: number;
};
type Saved = Execution & { savedMessageIds: readonly string[]; tipEntryId: string | null };
type Output = {
  role: 'assistant';
  delta: {
    content?: string;
    reasoning_content?: string;
    tool_calls?: readonly {
      index: number;
      id?: string;
      type?: 'function';
      function?: { name?: string; arguments?: string };
    }[];
  };
  finish_reason?: 'stop' | 'length' | 'tool_calls' | 'deferred';
  snapshot?: { role: 'assistant'; content: string; reasoning_content: string; tool_calls: readonly ToolCall[] };
};
type SourceMessage = { sessionId: string; runId: string; messageId: string };
type Assist = { sessionId: string; requestId: string; timestamp: number };
export type SessionEventData = {
  'plugin.runData.committed': {sessionId:string;runId:string;assistantEntryId:string;pluginId:string};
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
    deletedMessageIds: readonly string[];
  };
  'run.summarizing': Execution;
  'run.summarized': Execution & { entryId: string };
  'run.delta': Execution & { messageId: string; messages: readonly [Output] };
  'run.usage': Execution & { usage: RunUsage };
  'run.completed': Saved;
  'run.stopped': Saved & { stop_reason: StopReason };
  'message.deleted': SourceMessage & { assistantEntryId: string; tipEntryId: string | null };
  'state.changed': { scope: Scope; path: string; value: Value };
  'reply_assist.delta': Assist & { delta: { content: string } };
  'reply_assist.completed': Assist & { snapshot: { content: string } };
  'reply_assist.stopped': Assist & { snapshot: { content: string }; stop_reason: string };
};
export type StageEvent<K extends string = keyof SessionEventData> = K extends keyof SessionEventData
  ? { event: K; data: SessionEventData[K] }
  : K extends `plugin:${string}`
    ? {event: K extends 'plugin:*' ? `plugin:${string}` : K; data:{pluginId:string;sessionId:string;runId:string;assistantEntryId:string;timestamp:number;name:string;payload:Value}}
    : { event: K; data: unknown };

export type WireEvent = { event: string; data: Record<string, unknown> };
export type Accepted = {
  runId: string;
  assistantEntryId: string;
  userEntryId: string;
  userMessage: Extract<Message, { role: 'user' }>;
  tipEntryId: string | null;
  deletedMessageIds: string[];
};
export type Command = <T>(method: string, input: object, signal?: AbortSignal) => Promise<T>;
