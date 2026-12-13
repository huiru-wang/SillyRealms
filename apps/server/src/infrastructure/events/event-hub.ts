export type SessionEvent = {
  event: string;
  data: Record<string, unknown>;
};

type Listener = (event: SessionEvent) => void;

/** Synchronous, session-scoped delivery; subscribers never own business execution. */
export class EventHub {
  private readonly listeners = new Map<string, Set<Listener>>();

  private readonly namedListeners = new Map<string, Set<Listener>>();

  subscribeByName(name: string, listener: Listener): () => void {
    const set = this.namedListeners.get(name) ?? new Set<Listener>();
    const subscription: Listener = event => listener(event);
    set.add(subscription);
    this.namedListeners.set(name, set);
    return () => {
      set.delete(subscription);
      if (!set.size && this.namedListeners.get(name) === set) this.namedListeners.delete(name);
    };
  }

  subscribe(sessionId: string, listener: Listener): () => void {
    let listeners = this.listeners.get(sessionId);
    if (!listeners) {
      listeners = new Set();
      this.listeners.set(sessionId, listeners);
    }
    // Each subscription owns its removal, including repeated use of one callback.
    const subscription: Listener = event => listener(event);
    listeners.add(subscription);
    return () => {
      listeners.delete(subscription);
      if (listeners.size === 0 && this.listeners.get(sessionId) === listeners) {
        this.listeners.delete(sessionId);
      }
    };
  }

  broadcast(event:SessionEvent): void {
    this.deliver(this.namedListeners.get(event.event), event);
    for (const listeners of this.listeners.values()) this.deliver(listeners, event);
  }

  publish(sessionId: string, event: SessionEvent): void {
    this.deliver(this.namedListeners.get(event.event), event);
    this.deliver(this.listeners.get(sessionId), event);
  }

  private deliver(listeners: Set<Listener> | undefined, event: SessionEvent) {
    if (!listeners) return;
    for (const listener of [...listeners]) {
      if (!listeners.has(listener)) continue;
      try { listener(event); }
      catch { /* One subscriber cannot interrupt the publisher or its siblings. */ }
    }
  }
}
