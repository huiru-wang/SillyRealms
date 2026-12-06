export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type NarrativeExecution = Readonly<{
  kind: 'narrative';
  sessionId: string;
  latestRunId: string;
  executionId: string;
  mode: 'model';
  input: Readonly<{ messageId: string; text: string }> | null;
}>;
export type ExecutionContext = NarrativeExecution;
export type PluginContext = {
  readonly nodes: ReadonlyArray<
    Readonly<{
      id: string;
      kind: 'system' | 'custom' | 'context';
      messages: ReadonlyArray<
        Readonly<{
          role: 'system' | 'user' | 'assistant';
          content: string;
          timestamp?: number;
          messageId?: string;
          runId?: string;
        }>
      >;
    }>
  >;
};
export type ContextEdits = { edits: { nodeId: string; messageIndex: number; content: string }[] };
export type Output = Readonly<{ text: string }>;
export interface SRPluginApi {
  readonly kv: { get(key: string): Promise<Json | undefined>; set(key: string, value: Json): Promise<void> };
  readonly runData: {
    get(runId: string): Promise<Json | null>;
    getRecord(runId: string): Promise<{ runId: string; dataVersion: number; data: Json } | null>;
  };
  readonly events: { emit(name: string, payload: Json): Promise<void> };
}
type Awaitable<T> = T | Promise<T>;
export type HookPayload = {
  'context:afterRender': PluginContext;
  'output.afterGenerate': Output;
};
type HookResult = { 'context:afterRender': void | ContextEdits; 'output.afterGenerate': void };
type HookExecution = { 'context:afterRender': NarrativeExecution; 'output.afterGenerate': ExecutionContext };
/** Only a committed output notification can write its bound Run record. */
type OutputApi = SRPluginApi & { runData: { save(data: Json): Promise<void> } };
type Listener<K extends keyof HookPayload> = {
  handle(payload: HookPayload[K], execution: HookExecution[K],
    api: K extends 'output.afterGenerate' ? OutputApi : SRPluginApi): Awaitable<HookResult[K]>;
};
export interface SRPluginHooks {
  'plugin:installed'?: { handle(api: Pick<SRPluginApi, 'kv'>): Promise<void> };
  'context:afterRender'?: Listener<'context:afterRender'>;
  'output.afterGenerate'?: Listener<'output.afterGenerate'> & { sources?: readonly ('narrative' | 'plugin')[] };
}

export type PluginEvent = {
  event: `plugin:${string}`;
  data: {
    pluginId: string;
    sessionId: string;
    runId: string;
    assistantEntryId: string;
    timestamp: number;
    name: string;
    payload: Json;
  };
};
/** Display text supplied by one manifest locale file. Omitted fields use the manifest defaults. */
export type SRPluginTranslation = { name?: string; description?: string };

export type SRPluginManifest = {

  id: string;
  version: string;
  name: string;
  main?: string;
  description?: string;
  author?: string;
  homepage?: string;
  license?: string;
  icon?: string;
  minHostVersion?: string;
  locales?: Record<string, string>;
  runDataVersion?: number;
} & ({specVersion:1; ui?: {setting?:string;components?:string[]}} | {
  specVersion:2; components?: {id:string;path:string}[];
  ui?: {setting?:string;stage_extensions?: {id:string;slot:'header'|'sidebar'|'floating'|'story.before'|'story.after'|'composer.button';component:string}[]};
});
