import {stateAPI} from './component-api.ts';
import type {
  Accepted,
  Command,
  ReadOptions,
  Run,
  RunPage,
  RunQuery,
  SessionView,
  SetDraftResult,
  StageEvent,
  WireEvent,
  WorldView,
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
  active: { runId: string } | null = null;
  status: SessionView['status'] = 'unknown';
  latestRunId: string | null = null;
  runtimeConfig: SessionView['runtimeConfig'] = null;
  draft = '';
  prediction: {readonly text: string} | null = null;
  draftRevision = 0;
  draftGeneration = 0;
  stateRevision = 0;
  readonly command: Command;
  readonly state: ReturnType<typeof stateAPI>;
  private readonly readLatest:(signal:AbortSignal)=>Promise<RunPage>;
  constructor(command: Command, readLatest = (signal:AbortSignal)=>command<RunPage>('runs.query',{limit:1},signal)) {
    this.readLatest=readLatest;
    this.state = stateAPI(command,()=>{this.stateRevision++;this.changed();});
    this.command = command;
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
  updateConfig(value: SessionView['runtimeConfig']) {
    if (this.closed || !this.connected || this.runtimeConfig === value) return;
    this.runtimeConfig = value && Object.freeze(value);
    this.changed();
  }
  connection(connected: boolean) {
    this.prediction = null;
    this.runtimeConfig = null;
    this.connected = connected;
    this.status = 'unknown';
    this.latestRunId = null;
    this.active = null;
    this.executionRevision++;
    this.controller?.abort();
    clearTimeout(this.retry);
    this.changed();
    if (connected) void this.calibrate();
  }
  async calibrate() {
    this.controller?.abort();
    const controller = new AbortController();
    this.controller = controller;
    const revision = this.executionRevision;
    try {
      const page = await this.readLatest(controller.signal);
      if (controller.signal.aborted || revision !== this.executionRevision || !this.connected) return;
      const run = page.items[0];
      if (
        page.activeRunId &&
        (!run || run.id !== page.activeRunId || !['running', 'stopping'].includes(run.status))
      )
        throw Error('RUN_ID_MISMATCH');
      if (page.activeRunId || this.latestRunId !== (run?.id ?? null)) this.prediction = null;
      this.latestRunId = run?.id ?? null;
      this.active = page.activeRunId ? { runId: run.id } : null;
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
  private accepted(runId: string) {
    this.prediction = null;
    this.latestRunId = runId;
    this.active = { runId };
    this.status = 'generating';
    this.executionRevision++;
    this.changed();
  }
  accept(event: WireEvent) {
    if (this.closed) return;
    const e = event as StageEvent;
    switch (e.event) {
      case 'run.created':
        this.accepted(e.data.runId);
        break;
      case 'run.completed':
      case 'run.stopped':
        if (!this.active && this.status === 'unknown') {
          void this.calibrate();
          break;
        }
        if (this.active?.runId === e.data.runId) {
          this.active = null;
          this.status = 'idle';
          this.executionRevision++;
          this.changed();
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
  private submitting = false;
  private async submit(method: string, input: object) {
    if (this.closed || this.submitting || this.status !== 'idle') throw Error('SESSION_NOT_IDLE');
    this.submitting = true;
    const revision = this.executionRevision;
    try {
      const result = await this.command<Accepted>(method, input);
      if (!this.closed && this.executionRevision === revision)
        this.accepted(result.runId);
      return result;
    } catch (reason) {
      if (!this.closed && this.connected) void this.calibrate();
      throw reason;
    } finally {
      this.submitting = false;
    }
  }
  send = (text: string) => this.submit('session.send', { text });
  edit = (text: string) => {
    this.draft = text;
    this.draftRevision++;
    this.changed();
  };
  offerComposerPrediction = (text: string): (() => void) => {
    const value = typeof text === 'string' ? text.trim() : '';
    if (this.closed || !this.connected || this.status !== 'idle' ||
        !value || value.length > 100000 || value.startsWith('/') || /[\r\n\u2028\u2029]/u.test(value))
      return () => {};
    const offer = { text: value };
    this.prediction = offer;
    this.changed();
    return () => {
      if (this.prediction !== offer) return;
      this.prediction = null;
      this.changed();
    };
  };
  setDraft = async (text: string): Promise<SetDraftResult> => {
    if (this.closed) return { ok: false, reason: 'session_closed' };
    if (typeof text !== 'string' || text.length > 100000) return { ok: false, reason: 'draft_too_long' };
    this.draftGeneration++;
    this.edit(text);
    return { ok: true };
  };
  close() {
    this.closed = true;
    this.prediction = null;
    this.runtimeConfig = null;
    this.controller?.abort();
    clearTimeout(this.retry);
    this.listeners.clear();
    this.observers.clear();
  }
}
export type { WorldView };
