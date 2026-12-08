import { api } from '../api.ts';
import type {RunPage} from '../../../../packages/sr-sdk/src/stage-contract.ts';
import { hostFetch } from './android.ts';
import type { WireEvent } from '../../../../packages/sr-sdk/src/stage-contract.ts';

export const contextActivationEvent = 'session.context_activation.updated';

/** Parse a named SSE independently of fetch chunk boundaries. Comments are transport heartbeats. */
export async function readSessionEvents(body: ReadableStream<Uint8Array>, receive: (event: WireEvent) => void) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let name = '',
    data: string[] = [],
    fragments: string[] = [];
  let skipLF = false;
  function line(text: string) {
    if (!text) {
      if (name && data.length) receive({ event: name, data: JSON.parse(data.join('\n')) });
      name = '';
      data = [];
      return;
    }
    const colon = text.indexOf(':');
    if (colon < 1) return;
    const field = text.slice(0, colon);
    const value = text.slice(colon + 1).replace(/^ /, '');
    if (field === 'event') name = value;
    if (field === 'data') data.push(value);
  }
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      const chunk = decoder.decode(next.value, { stream: true });
      if (!chunk) continue;
      let start: number = skipLF && chunk.startsWith('\n') ? 1 : 0;
      skipLF = false;
      for (let i = start; i < chunk.length; i++) {
        const ch = chunk[i];
        if (ch !== '\n' && ch !== '\r') continue;
        fragments.push(chunk.slice(start, i));
        line(fragments.join(''));
        fragments = [];
        if (ch === '\r') {
          if (chunk[i + 1] === '\n') i++;
          else skipLF = i + 1 === chunk.length;
        }
        start = i + 1;
      }
      if (start < chunk.length) fragments.push(chunk.slice(start));
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
export class SessionChannel {
  private readonly listeners = new Set<(event: WireEvent) => void>();
  private readonly connections = new Set<() => void>();
  private readonly controller = new AbortController();
  private timer?: ReturnType<typeof setTimeout>;
  connected = false;
  catalogRevision = 0;
  private latest?:Promise<RunPage>;
  private catalogRead?:ReturnType<typeof import('../features/worlds/stage-package').readComponentCatalog>;
  readCatalog = () => {
    if (!this.catalogRead) {
      const read = import('../features/worlds/stage-package').then(module=>module.readComponentCatalog(this.controller.signal));
      this.catalogRead=read;
      void read.catch(()=>{if(this.catalogRead===read) this.catalogRead=undefined;});
    }
    return this.catalogRead;
  };
  calibrate = () => {
    if (!this.connected) return Promise.reject(Error('SESSION_UNAVAILABLE'));
    if (!this.latest) {
      const read=api<RunPage>('v1/sessions/'+encodeURIComponent(this.sessionId)+'/narrative/runs?limit=1',
        {signal:this.controller.signal,cache:'no-store'});
      this.latest=read;
      void read.catch(()=>{if(this.latest===read) this.latest=undefined;});
    }
    return this.latest;
  };
  readonly sessionId: string;
  constructor(sessionId: string) {
    this.sessionId = sessionId;
  }
  subscribe = (listener: (event: WireEvent) => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  subscribeStage = (listener: (event: WireEvent) => void) => this.subscribe(event => {
    if (event.event !== contextActivationEvent) listener(event);
  });
  watch = (listener: () => void) => {
    this.connections.add(listener);
    return () => {
      this.connections.delete(listener);
    };
  };
  private connection(value: boolean) {
    this.latest=undefined;
    if (!value) { this.catalogRead=undefined; this.catalogRevision++; }
    this.connected = value;
    for (const fn of this.connections) fn();
  }
  async open() {
    const { signal } = this.controller;
    try {
      const response = await hostFetch('/api/v1/sessions/' + encodeURIComponent(this.sessionId) + '/events', {
        signal,
        cache: 'no-store',
        headers: { Accept: 'text/event-stream' },
      });
      if (!response.ok || !response.body || !response.headers.get('content-type')?.startsWith('text/event-stream'))
        throw Error('SSE_UNAVAILABLE');
      if (signal.aborted) return;
      this.connection(true);
      await readSessionEvents(response.body, (event) => {
        if (signal.aborted) return;
        if (event.event==='plugins.catalog.updated') {this.catalogRead=undefined;this.catalogRevision++;}
        if (event.event.startsWith('run.')) this.latest=undefined;
        for (const listener of this.listeners) {
          try {
            listener(event);
          } catch (error) {
            console.error(error);
          }
        }
      });
    } catch {
      /* Connection state drives recovery in the frame. */
    }
    if (!signal.aborted) {
      this.connection(false);
      this.timer = setTimeout(() => void this.open(), 1000);
    }
  }
  close() {
    clearTimeout(this.timer);
    this.controller.abort();
    this.listeners.clear();
    this.connections.clear();
  }
}
