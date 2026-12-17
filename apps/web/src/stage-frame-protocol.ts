import {imageDefaultTimeoutMs, imageMaxTimeoutMs} from '@sillyrealms/sdk/image-contract';
import {ttsDefaultTimeoutMs,ttsMaxTimeoutMs} from '@sillyrealms/sdk/tts-contract';
import {agentDefaultTimeoutMs, agentMaxTimeoutMs} from '@sillyrealms/sdk/agent-contract';
import { isAppLocale, type AppLocale } from '@sillyrealms/sdk/locale';
import type { Command } from '../../../packages/sr-sdk/src/stage-contract.js';

const capabilityDeadlines = new Map<string, [number, number]>([
  ['agent.execute', [agentDefaultTimeoutMs, agentMaxTimeoutMs]],
  ['agent.run', [agentDefaultTimeoutMs, agentMaxTimeoutMs]],
  ['agent.complete', [agentDefaultTimeoutMs, agentMaxTimeoutMs]],
  ['capabilities.tts', [ttsDefaultTimeoutMs, ttsMaxTimeoutMs]],
  ['capabilities.generateImages', [imageDefaultTimeoutMs, imageMaxTimeoutMs]],
]);

type Port = Pick<MessagePort, 'postMessage' | 'close'>;
type Pending = { resolve(value: unknown): void; reject(error: Error): void; cleanup(): void; onAccepted?: Parameters<Command>[3], onEvent?: Parameters<Command>[4] };

/** Frame command transport. It has no API access and does not own feature state. */
export class StageBridge {
  private port: Port | null = null;
  private sequence = 0;
  private readonly pending = new Map<number, Pending>();
  private readonly timeout: number;
  constructor(timeout = 30_000) {
    this.timeout = timeout;
  }

  connect(port: Port): void {
    this.disconnect();
    this.port = port;
  }

  command: Command = <T>(method: string, input: object, signal?: AbortSignal, onAccepted?: Parameters<Command>[3], onEvent?: Parameters<Command>[4]): Promise<T> => {
    const port = this.port;
    if (!port) return Promise.reject(Error('SESSION_CLOSED'));
    if (this.pending.size >= 100) return Promise.reject(Error('PENDING_LIMIT'));
    signal?.throwIfAborted();
    const id = ++this.sequence;
    return new Promise((resolve, reject) => {
      const cancel = (reason: Error) => {
        if (!this.pending.delete(id)) return;
        cleanup();
        try {
          port.postMessage({ type: 'cancel', id });
        } catch {
          /* The port may already have closed. */
        }
        reject(reason);
      };
      const abort = () => cancel(new DOMException('Aborted', 'AbortError'));
      let deadline = this.timeout;
      const limits = capabilityDeadlines.get(method);
      if (limits) {
        const ms = 'timeoutMs' in input && typeof input.timeoutMs === 'number' ? input.timeoutMs : limits[0];
        deadline += Math.min(limits[1], Math.max(0, ms));
      }
      const timer = setTimeout(() => cancel(Error('REQUEST_TIMEOUT')), deadline);
      const cleanup = () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
      };
      this.pending.set(id, { resolve: resolve as (value: unknown) => void, reject, cleanup, onAccepted, onEvent });
      signal?.addEventListener('abort', abort, { once: true });
      try {
        port.postMessage({ type: 'request', id, method, data: input });
      } catch (error) {
        this.pending.delete(id);
        cleanup();
        reject(error);
      }
    });
  };

  receive(payload: unknown): boolean {
    if (!payload || typeof payload !== 'object') return false;
    const response = payload as { type?: unknown; id?: unknown; data?: unknown; error?: unknown };
    if (!Number.isSafeInteger(response.id)) return false;
    if (response.type === 'progress') {
      const notify = this.pending.get(response.id as number)?.onEvent;
      if (notify) {
        try { notify(response.data as Parameters<typeof notify>[0]); }
        catch (error) { console.error('Agent event callback', error); }
      }
      return true;
    }
    if (response.type === 'accepted' && typeof response.data === 'string') {
      const pending = this.pending.get(response.id as number);
      if (pending?.onAccepted) {
        const notify = pending.onAccepted;
        pending.onAccepted = undefined;
        try { notify(response.data); } catch (error) { console.error('Run accepted callback', error); }
      }
      return true;
    }
    if (response.type !== 'response') return false;
    const request = this.pending.get(response.id as number);
    if (!request) return false;
    this.pending.delete(response.id as number);
    request.cleanup();
    if (typeof response.error === 'string')
      request.reject(
        Object.assign(Error(response.error), {
          code: response.error,
          usage: (payload as {usage?:unknown}).usage,
          status: (payload as { status?: number }).status,
        })
      );
    else request.resolve(response.data);
    return true;
  }

  disconnect(message = 'stage:bridge.disconnected'): void {
    this.port?.close();
    this.port = null;
    for (const request of this.pending.values()) {
      request.cleanup();
      request.reject(Error(message));
    }
    this.pending.clear();
  }
}

/** Deployment and the parent handshake must agree on the exact trusted Web origin. */
export function stageHostOrigin(search: string, frameOrigin: string, allowedOrigin: string): string | null {
  try {
    const raw = new URLSearchParams(search).get('hostOrigin'),
      host = new URL(raw ?? ''),
      frame = new URL(frameOrigin);
    return raw === allowedOrigin &&
      raw === host.origin &&
      ['http:', 'https:'].includes(host.protocol) &&
      host.origin !== frame.origin &&
      !(host.protocol === 'https:' && frame.protocol !== 'https:')
      ? host.origin
      : null;
  } catch {
    return null;
  }
}

/** Wait for a validated Host locale before mounting content; later changes never replay the render. */
export class FrameLocale {
  private ready = false;
  private active = true;
  private revision = 0;
  private pending: (() => void) | undefined;
  private readonly apply: (locale: AppLocale) => unknown | Promise<unknown>;
  constructor(apply: (locale: AppLocale) => unknown | Promise<unknown>) {
    this.apply = apply;
  }

  render(render: () => void): void {
    if (!this.active) return;
    if (this.ready) render();
    else this.pending = render;
  }

  async receive(value: unknown): Promise<boolean> {
    if (!this.active || !isAppLocale(value)) return false;
    const revision = ++this.revision;
    await this.apply(value);
    if (!this.active || revision !== this.revision) return false;
    this.ready = true;
    const pending = this.pending;
    this.pending = undefined;
    pending?.();
    return true;
  }

  close(): void {
    this.active = false;
    this.ready = false;
    this.pending = undefined;
    this.revision++;
  }
}
