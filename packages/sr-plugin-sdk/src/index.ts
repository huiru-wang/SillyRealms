export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type PluginRun = Readonly<{
  sessionId: string;
  runId: string;
  assistantMessageId: string;
  mode: 'model';
  input: { messageId: string; text: string } | null;
}>;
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
export type Hit = { tag: string; text: string; payload: string; start: number; end: number };
export type Output = { kind: 'text'; text: string } | { kind: 'matches'; matches: Hit[] };
export interface SRPluginApi {
  readonly kv: { get(key: string): Promise<Json | undefined>; set(key: string, value: Json): Promise<void> };
  readonly runData: {
    get(runId: string): Promise<Json | null>;
    getRecord(runId: string): Promise<{ runId: string; dataVersion: number; data: Json } | null>;
  };
  readonly events: { emit(name: string, payload: Json): Promise<void> };
}
type Awaitable<T> = T | Promise<T>;
export interface SRPluginHooks {
  'plugin:installed'?: { handle(api: Pick<SRPluginApi, 'kv'>): Promise<void> };
  'context:afterRender'?: {
    handle(ctx: PluginContext, run: PluginRun, api: SRPluginApi): Awaitable<void | ContextEdits>;
  };
  'run:afterGenerate'?: {
    match?: readonly { tag: string }[];
    handle(output: Output, run: PluginRun, api: SRPluginApi): Awaitable<void | { data?: Json }>;
  };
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
  ui?: {setting?:string;stage_extensions?: {id:string;slot:'header'|'sidebar'|'floating'|'story.before'|'story.after';component:string}[]};
});
