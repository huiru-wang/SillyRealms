type Surface = 'world-preview' | 'plugin-setting' | 'session-stage';

type FrameHost = {
  surface: Surface;
  url: URL;
  source: () => Window | null | undefined;
  signal: AbortSignal;
  onConnect: (port: MessagePort) => void;
  onNavigate: () => void;
};

/** Install before assigning src. Only the document which created the port can receive init. */
export function listenForFrame({surface, url, source, signal, onConnect, onNavigate}: FrameHost) {
  let port: MessagePort | undefined;
  let loaded = false;
  let closed = signal.aborted;
  function close() {
    closed = true;
    window.removeEventListener('message', accept);
    if (port) {
      port.onmessage = null;
      port.close();
    }
  }
  function navigated() {
    if (closed) return;
    close();
    onNavigate();
  }
  function accept(event: MessageEvent) {
    if (closed || port || !event.source || event.source !== source() || event.origin !== url.origin ||
        event.data?.type !== 'frame-ready' || event.data.surface !== surface ||
        event.data.nonce !== url.hash.slice(1) || event.ports.length !== 1) return;
    window.removeEventListener('message', accept);
    port = event.ports[0];
    port.addEventListener('message', event => {
      if (event.data?.type === 'frame-leaving') navigated();
    }, {signal});
    onConnect(port);
    port.start();
  }
  window.addEventListener('message', accept, {signal});
  signal.addEventListener('abort', close, {once: true});
  // load observes a subsequent document navigation even if the old frame never connected.
  return (frame: HTMLIFrameElement) => {
    if (frame.src !== url.href || frame.contentWindow !== source()) return;
    if (loaded) navigated();
    loaded = true;
  };
}

export function offerFramePort(surface: Surface, host: string | null, nonce: string, bind: (port: MessagePort) => void) {
  if (!host || !nonce || window.parent === window) return;
  const {port1, port2} = new MessageChannel();
  bind(port1);
  port1.start();
  window.addEventListener('pagehide', () => {
    port1.postMessage({type: 'frame-leaving'});
    port1.close();
  }, {once: true});
  window.parent.postMessage({type: 'frame-ready', surface, nonce}, host, [port2]);
}
