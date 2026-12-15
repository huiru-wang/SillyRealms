import type {StageSessionConfig} from '@sillyrealms/sdk';
import {readSession, type SessionDetail} from './client.ts';
import type {Session, SessionRuntimeConfig} from './types.ts';

function sameSelection(a: SessionRuntimeConfig, b: SessionRuntimeConfig) {
  return a.narrativePresetId === b.narrativePresetId && a.apiModelConfigId === b.apiModelConfigId
    && a.thinkingLevel === b.thinkingLevel && a.fontSize === b.fontSize;
}

/** One owner per SessionPage. Detail and stage reads can finish in either order. */
export class SessionDetails {
  private readonly id: string;
  private readonly onItem: (item: Session) => void;
  private readonly onError: (message: string) => void;
  private readonly listeners = new Set<() => void>();
  private request?: AbortController;
  private generation = 0;
  private started = false;
  private connected = false;
  private latest?: Session;
  private config: StageSessionConfig | null = null;

  constructor(id: string, onItem: (item: Session) => void, onError: (message: string) => void) {
    this.id = id;
    this.onItem = onItem;
    this.onError = onError;
  }

  get current() { return this.config; }
  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  private publish(next: StageSessionConfig | null) {
    const current = this.config;
    if (current === next || (current && next && sameSelection(current, next)
      && current.narrativePreset.revision === next.narrativePreset.revision)) return;
    this.config = next;
    for (const listener of this.listeners) listener();
  }

  private invalidate() {
    this.request?.abort();
    this.request = undefined;
    return ++this.generation;
  }

  connection(connected: boolean) {
    this.connected = connected;
    this.invalidate();
    if (!connected) this.publish(null);
    // Cover the gap between the initial HTTP read and SSE subscription.
    // Reconnects already start a full stage read in SessionPage.
    else if (this.started) void this.refresh();
    this.started = false;
  }

  private accept(item: SessionDetail, generation: number) {
    if (generation !== this.generation || !this.connected) {
      // A superseded stage response can still supply the initial toolbar while offline.
      if (!this.latest) this.onItem(item);
      return;
    }
    if (this.latest && item.updatedAt < this.latest.updatedAt) return;
    const preset = this.config?.narrativePreset;
    if (preset && preset.id === item.runtimeConfig.narrativePresetId && preset.revision > item.runtimeConfig.narrativePreset.revision) return;
    this.latest = item;
    this.onItem(item);
    this.onError('');
    this.publish(item.runtimeConfig);
  }

  saved(item: Session) {
    if (item.id !== this.id || (this.latest && item.updatedAt < this.latest.updatedAt)) return;
    this.latest = item;
    this.onItem(item);
    // PATCH has no preset metadata. Only an authorized detail read may publish a new snapshot.
    if (this.config && !sameSelection(this.config, item.runtimeConfig)) this.publish(null);
  }

  async loadStage(signal: AbortSignal) {
    const generation = this.invalidate();
    this.started = !this.connected;
    const {item, stage} = await readSession(this.id, signal, 'stage');
    signal.throwIfAborted();
    this.accept(item, generation);
    return stage;
  }

  async refresh() {
    if (!this.connected) return;
    const generation = this.invalidate();
    const request = new AbortController();
    this.request = request;
    try {
      const {item} = await readSession(this.id, request.signal);
      if (!request.signal.aborted) this.accept(item, generation);
    } catch (error) {
      if (request.signal.aborted) return;
      this.publish(null);
      this.onError(String(error));
    } finally {
      if (this.request === request) this.request = undefined;
    }
  }

  close() {
    this.connected = false;
    this.invalidate();
    this.listeners.clear();
    this.config = null;
  }
}
