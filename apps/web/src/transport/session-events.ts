import { api } from '../api.ts';
import type {RunPage} from '../../../../packages/sr-sdk/src/stage-contract.ts';
import { hostFetch } from './android.ts';
import type { WireEvent } from '../../../../packages/sr-sdk/src/stage-contract.ts';

import {readEvents as readSessionEvents} from './sse.ts';
export {readSessionEvents};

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
      const read=api<RunPage>('v1/sessions/'+encodeURIComponent(this.sessionId)+'/threads/main/runs?limit=1',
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
        if (event.event.startsWith('run.') && event.data.threadId === 'main') this.latest=undefined;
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
