export type Value = null | boolean | number | string | Value[] | { [k: string]: Value };
export type Scope = 'global' | 'session' | 'message';
export type Target = { scope: 'global' | 'session' } | { scope: 'message'; entryId?: string };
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
export type Position = 'left' | 'center' | 'right' | 'top' | 'topleft' | 'topright' | 'truecenter';
export type Sprite = { position: Position; characterId: string; spriteId: string; asset: string };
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
type Diagnostic = { errorCode: string };
type StateUpdateRow =
  | { status: 'success'; path: string; value: Value; reason?: string }
  | {
      status: 'invalid_json' | 'invalid_update' | 'invalid_path' | 'invalid_value' | 'processing_error';
      path?: string;
      value?: Value;
      reason?: string;
      errorCode?: string;
      statePath?: string;
      rulePath?: string;
    };
export type RunCapabilities = {
  /** Captured envelope from this assistant entry, prior to any playback validation. */
  vn?: { status: 'success'; rawXml: string } | { status: 'invalid_tag' | 'processing_error' };
  stateUpdate?: {
    status: 'no_updates' | 'success' | 'partial_success' | 'invalid_updates' | 'invalid_tag' | 'processing_error';
    updates: readonly StateUpdateRow[];
    errors?: readonly Diagnostic[];
  };
  actionSuggestions?: {
    status:
      | 'no_suggestions'
      | 'success'
      | 'partial_success'
      | 'invalid_tag'
      | 'invalid_json'
      | 'invalid_suggestions'
      | 'processing_error';
    items: readonly string[];
    errors?: readonly Diagnostic[];
  };
  characterSprite?: {
    status: 'success' | 'partial_success' | 'invalid_items' | 'invalid_tag' | 'processing_error';
    items: readonly Sprite[];
    errors?: readonly (Diagnostic & { line?: number })[];
  };
};
export type Run = {
  id: string;
  assistantEntryId: string;
  createdAt: number;
  messages: readonly Message[];
  capabilities: RunCapabilities;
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

export type StageResource = { id: string; asset: string } & (
  { type: 'sprite'; characterId: string } | { type: 'music' | 'background' | 'sound' }
);

export type WorldView = {
  resources: readonly StageResource[];
  id: string;
  name: string;
  characters: readonly { id: string; name: string; avatar?: string }[];
  stateRoots: Readonly<Record<Scope, readonly string[]>>;
  queryGlobal(paths: readonly string[], options?: ReadOptions): Promise<readonly Field[]>;
  assetUrl(ref: string | null | undefined, source?: AssetSource): string | null;
};

export type SessionStatus = 'unknown' | 'idle' | 'generating';
export type SessionCapabilities = {
  /** Whether the bound narrative preset enables its characterSprite node. */
  readonly characterSprites: boolean;
  readonly actionSuggestions: boolean;
};
export type SetDraftResult =
  | { ok: true }
  | { ok: false; reason: 'assist_active' | 'draft_too_long' | 'session_closed' };
export type SessionView = {
  readonly status: SessionStatus;
  readonly capabilities: SessionCapabilities;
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
  'action_suggestions.created': SourceMessage & { items: readonly string[] };
  'character_sprite.changed': SourceMessage & { items: readonly Sprite[] };
  'reply_assist.delta': Assist & { delta: { content: string } };
  'reply_assist.completed': Assist & { snapshot: { content: string } };
  'reply_assist.stopped': Assist & { snapshot: { content: string }; stop_reason: string };
};
export type StageEvent<K extends string = keyof SessionEventData> = K extends keyof SessionEventData
  ? { event: K; data: SessionEventData[K] }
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
