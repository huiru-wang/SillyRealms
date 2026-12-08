import { createPluginKV } from './plugin-kv.ts';
import {stageSpeech} from './speech.ts';
import type {
  Accepted,
  Command,
  Field,
  ReadOptions,
  PluginView,
  PluginRunRecord,
  Run,
  RunPage,
  RunQuery,
  SessionView,
  SetDraftResult,
  StageEvent,
  Target,
  Value,
  WireEvent,
  WorldView,
  Write,
  WriteResult,
} from '../stage-contract.ts';

export class SessionRuntime {
  private observers = new Set<() => void>();
  private listeners = new Set<(event: WireEvent) => void>();
  private revision = 0;
  private executionRevision = 0;
  private controller?: AbortController;
  private retry?: ReturnType<typeof setTimeout>;
  private closed = false;
  connected = false;
  tip: string | null = null;
  active: { runId: string; assistantEntryId: string } | null = null;
  status: SessionView['status'] = 'unknown';
  latestRunId: string | null = null;
  latestUserId: string | null = null;
  canRegenerate = false;
  draft = '';
  draftRevision = 0;
  assistId: string | null = null;
  private assistOriginal = '';
  private assistOutput = '';
  async startAssist(requestId: string) {
    if (this.closed || this.assistId) throw Error('ASSIST_UNAVAILABLE');
    this.assistOriginal = this.draft;
    this.assistOutput = '';
    this.assistId = requestId;
    this.changed();
    try {
      await this.command('assist.start', { requestId, draftText: this.assistOriginal });
    } catch (error) {
      if (this.assistId === requestId) {
        this.assistId = null;
        this.changed();
      }
      throw error;
    }
  }
  stateRevision = 0;
  readonly capabilities: {tts: ReturnType<typeof stageSpeech>};
  readonly command: Command;
  constructor(command: Command) {
    this.command = command;
    this.capabilities = {tts: stageSpeech(command)};
  }
  watch = (listener: () => void) => {
    this.observers.add(listener);
    return () => {
      this.observers.delete(listener);
    };
  };
  version = () => this.revision;
  changed = () => {
    this.revision++;
    for (const listener of this.observers) listener();
  };
  pluginView(pluginId: string): PluginView {
    return {
      kv: createPluginKV({
        get: async key => (await this.command<{value?: Value}>('plugin.kv.get', {pluginId, key})).value,
        list: pattern => this.command('plugin.kv.list', {pluginId, pattern}),
        set: (key, value) => this.command('plugin.kv.set', {pluginId, key, value}),
      }),
      runData: {
        // Installed JS plugins may still pass a cancellation signal while switching Runs.
        getRecord: (runId, legacyOptions?: ReadOptions) =>
          this.command<PluginRunRecord | null>('plugin.runData.getRecord', { pluginId, runId }, legacyOptions?.signal),
      },
    };
  }
  readonly runs = {
    query: async (params: RunQuery = {}, options?: ReadOptions): Promise<RunPage> => {
      const page = await this.command<RunPage>('runs.query', params, options?.signal);
      return { ...page, items: [...page.items].reverse() };
    },
    get: (runId: string, options?: ReadOptions) => this.command<Run>('runs.get', { runId }, options?.signal),
  };
  readonly events: SessionView['events'] = {
    subscribe: <K extends string>(types: readonly [K, ...K[]], listener: (event: StageEvent<K>) => void) => {
      if (this.closed || !types.length || types.some((type) => typeof type !== 'string' || !type.trim()))
        throw Error('INVALID_SUBSCRIPTION');
      if (types.some(type => type.startsWith('plugin:') && type !== 'plugin:*' && !/^plugin:[a-z0-9][\w-]*\/[a-z0-9][\w-]*$/.test(type))) throw Error('INVALID_SUBSCRIPTION');
      const names = new Set<string>(types);
      const deliver = (event: WireEvent) => {
        if (names.has(event.event) || (names.has('plugin:*') && event.event.startsWith('plugin:'))) listener(structuredClone(event) as StageEvent<K>);
      };
      this.listeners.add(deliver);
      return () => {
        this.listeners.delete(deliver);
      };
    },
  };
  connection(connected: boolean) {
    this.connected = connected;
    this.status = 'unknown';
    this.latestRunId = null;
    this.active = null;
    this.executionRevision++;
    this.controller?.abort();
    clearTimeout(this.retry);
    if (!connected && this.assistId) {
      void this.command('assist.stop', { requestId: this.assistId }).catch(() => {});
      this.assistId = null;
    }
    this.changed();
    if (connected) void this.calibrate();
  }
  async calibrate() {
    this.controller?.abort();
    const controller = new AbortController();
    this.controller = controller;
    const revision = this.executionRevision;
    try {
      const page = await this.runs.query({ limit: 1 }, controller);
      if (controller.signal.aborted || revision !== this.executionRevision || !this.connected) return;
      const run = page.items[0];
      if (
        page.activeRunId &&
        (!run || run.id !== page.activeRunId || !['running', 'stopping'].includes(run.status))
      )
        throw Error('RUN_ID_MISMATCH');
      this.latestRunId = run?.id ?? null;
      this.latestUserId = run?.messages.find((message) => message.role === 'user')?.id ?? null;
      this.canRegenerate = this.latestUserId !== null;
      this.tip = page.tipEntryId;
      this.active = page.activeRunId ? { runId: run.id, assistantEntryId: run.assistantEntryId } : null;
      this.status = this.active ? 'generating' : 'idle';
      this.changed();
    } catch {
      if (!controller.signal.aborted && this.connected) {
        this.retry = setTimeout(() => {
          if (!this.closed) void this.calibrate();
        }, 1000);
      }
    }
  }
  private accepted(runId: string, assistantEntryId: string, userEntryId: string, tip: string | null) {
    this.latestRunId = runId;
    this.latestUserId = userEntryId;
    this.canRegenerate = true;
    this.active = { runId, assistantEntryId };
    this.tip = tip;
    this.status = 'generating';
    this.executionRevision++;
    this.changed();
  }
  accept(event: WireEvent) {
    if (this.closed) return;
    const e = event as StageEvent;
    switch (e.event) {
      case 'run.created':
        this.accepted(e.data.runId, e.data.assistantEntryId, e.data.messages[0].id, e.data.tipEntryId);
        break;
      case 'run.summarized':
        if (this.active?.assistantEntryId === e.data.assistantEntryId) {
          this.tip = e.data.entryId;
          this.changed();
        }
        break;
      case 'run.completed':
      case 'run.stopped':
        if (!this.active && this.status === 'unknown') {
          void this.calibrate();
          break;
        }
        if (this.active?.assistantEntryId === e.data.assistantEntryId) {
          this.tip = e.data.tipEntryId;
          this.active = null;
          this.status = 'idle';
          this.executionRevision++;
          this.changed();
        }
        break;
      case 'reply_assist.delta':
      case 'reply_assist.completed':
      case 'reply_assist.stopped':
        if (e.data.requestId === this.assistId) {
          if (e.event === 'reply_assist.delta') {
            this.assistOutput += e.data.delta.content;
            this.edit(this.assistOutput);
          } else {
            this.assistId = null;
            this.edit(
              e.event === 'reply_assist.stopped' && !e.data.snapshot.content
                ? this.assistOriginal
                : e.data.snapshot.content
            );
          }
        }
        break;
    }
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch (reason) {
        console.error('Session event listener', reason);
      }
    }
  }
  private async submit(method: string, input: object) {
    if (this.closed || this.status !== 'idle') throw Error('SESSION_NOT_IDLE');
    const revision = this.executionRevision;
    try {
      const result = await this.command<Accepted>(method, input);
      if (!this.closed && this.executionRevision === revision)
        this.accepted(result.runId, result.assistantEntryId, result.userEntryId, result.tipEntryId);
    } catch (reason) {
      if (!this.closed && this.connected) void this.calibrate();
      throw reason;
    }
  }
  send = (text: string) => this.submit('session.send', { text, expectedTipEntryId: this.tip });
  regenerate = () => this.submit('composer.regenerate', {});
  edit = (text: string) => {
    this.draft = text;
    this.draftRevision++;
    this.changed();
  };
  setDraft = async (text: string): Promise<SetDraftResult> => {
    if (this.closed) return { ok: false, reason: 'session_closed' };
    if (this.assistId) return { ok: false, reason: 'assist_active' };
    if (typeof text !== 'string' || text.length > 100000) return { ok: false, reason: 'draft_too_long' };
    this.edit(text);
    return { ok: true };
  };
  readonly state = {
    query: (target: Target, paths?: readonly string[], options?: ReadOptions) =>
      this.command<Field[]>('state.query', { target, paths }, options?.signal),
    update: async (target: Target, updates: readonly Write[]) => {
      const result = await this.command<WriteResult[]>('state.update', { target, updates });
      this.stateRevision++;
      this.changed();
      return result;
    },
  };
  close() {
    this.closed = true;
    this.controller?.abort();
    clearTimeout(this.retry);
    this.listeners.clear();
    this.observers.clear();
    this.assistId = null;
  }
}
export type { WorldView };
