import {connectReadingStyle} from '../styles/reading-style';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { currentLocale, i18n } from '../i18n/instance';
import { readAppearance } from '../styles/theme';
import { stageURL } from '../stage-url';
import { randomId } from '../random-id';
import type { SessionChannel } from '../transport/session-events';
import type { SessionCapabilities } from '../../../../packages/sr-sdk/src/stage-contract';
import type { WorldInfo } from '../../../../packages/sr-sdk/src/stage/context';
import type { StageWorld } from '../features/worlds/stage-world';
import { sessionOperations } from './commands';
import { ApiError } from '../api';
import { useNotify } from '../components/ui/Notifications';
import { notifySessionCommandError } from '../features/sessions/session-error-notices';
import styles from '../features/sessions/Sessions.module.css';

export type StageRender = {
  world: WorldInfo;
  modules: StageWorld['modules'];
  main: string;
  rules: StageWorld['rules'];
  assetBaseUrl: string | null;
  stageBaseUrl: string | null;
  debug: boolean;
};
type Props = {
  ready: boolean;
  config: unknown;
  render: StageRender;
  channel: SessionChannel;
  sessionId: string;
  capabilities: SessionCapabilities;
  fontSize: number;
  onReadyChange: (ready: boolean) => void;
  onFailure: (error: string) => void;
};
export function StageHost(props: Props) {
  const notify = useNotify();
  const latest = useRef(props);
  latest.current = props;
  const frame = useRef<HTMLIFrameElement>(null),
    current = useRef<MessagePort | null>(null);
  const [source, setSource] = useState<URL | null>(null);
  const probe = useRef(() => {});
  function appearance() {
    current.current?.postMessage({
      type: 'appearance',
      locale: currentLocale(),
      fontSize: latest.current.fontSize,
      ...readAppearance(),
    });
  }
  useLayoutEffect(() => {
    latest.current.onReadyChange(false);
    const nonce = randomId();
    let url: URL;
    try {
      url = stageURL(props.config, location.origin, nonce);
    } catch (error) {
      latest.current.onFailure(error instanceof Error ? error.message : String(error));
      return;
    }
    let ready = false,
      timer: ReturnType<typeof setTimeout>;
    const pending = new Map<number, AbortController>();
    let disconnectStyle: (() => void) | undefined;
    const close = () => {
      disconnectStyle?.();
      ready = false;
      current.current?.close();
      current.current = null;
      clearTimeout(timer);
      for (const ac of pending.values()) ac.abort();
      pending.clear();
    };
    function timeout() {
      clearTimeout(timer);
      timer = setTimeout(() => latest.current.onFailure('STAGE_TIMEOUT'), 15000);
    }
    const listen = (e: MessageEvent) => {
      if (
        current.current ||
        e.source !== frame.current?.contentWindow ||
        e.origin !== url.origin ||
        e.data?.type !== 'sr-ready' ||
        e.data.nonce !== nonce
      )
        return;
      const { port1, port2 } = new MessageChannel();
      current.current = port1;
      const ops = sessionOperations(props.sessionId, props.render.world.id, () => latest.current.capabilities);
      port1.onmessage = async ({ data }) => {
        if (current.current !== port1 || !data || typeof data !== 'object') return;
        if (data.type === 'ready-ack' && !ready) {
          ready = true;
          disconnectStyle = connectReadingStyle(port1);
          appearance();
          port1.postMessage({
            type: 'init',
            render: props.render,
            capabilities: latest.current.capabilities,
            connected: props.channel.connected,
          });
          return;
        }
        if (!ready) return;
        if (data.type === 'notice-error' || data.type === 'message-error') {
          if (typeof data.error === 'string' && data.error) notify({error: data.error.slice(0, 2048)});
          return;
        }
        if (data.type === 'mounted') {
          clearTimeout(timer);
          latest.current.onReadyChange(true);
          return;
        }
        if (data.type === 'root-error') {
          clearTimeout(timer);
          latest.current.onFailure(String(data.error));
          return;
        }
        if (data.type === 'cancel') {
          pending.get(data.id)?.abort();
          return;
        }
        if (data.type !== 'request' || !Number.isSafeInteger(data.id) || data.id <= 0 || pending.has(data.id))
          return;
        const ac = new AbortController();
        pending.set(data.id, ac);
        try {
          if (pending.size > 100 || new TextEncoder().encode(JSON.stringify(data)).byteLength > 2 * 1024 * 1024)
            throw Error('REQUEST_LIMIT');
          const result = await ops.dispatch(data.method, data.data, ac.signal);
          if (!ac.signal.aborted) port1.postMessage({ type: 'response', id: data.id, data: result });
        } catch (error) {
          if (ac.signal.aborted) return;
          const code = error instanceof ApiError ? error.errorCode : String(error instanceof Error ? error.message : error);
          port1.postMessage({ type: 'response', id: data.id, error: code, status: error instanceof ApiError ? error.status : undefined });
          notifySessionCommandError(data.method, code, notify);
        } finally {
          if (pending.get(data.id) === ac) pending.delete(data.id);
        }
      };
      frame.current?.contentWindow?.postMessage({ type: 'sr-connect', nonce }, url.origin, [port2]);
    };
    probe.current = () => {
      latest.current.onReadyChange(false);
      close();
      timeout();
      frame.current?.contentWindow?.postMessage({ type: 'sr-probe', nonce }, url.origin);
    };
    const off = props.channel.subscribeStage((event) => {
      if (ready) current.current?.postMessage({ type: 'event', event });
    });
    const watch = props.channel.watch(() => {
      if (ready) current.current?.postMessage({ type: 'connection', connected: props.channel.connected });
    });
    const observer = new MutationObserver(appearance);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['style', 'class', 'data-theme', 'data-theme-id'],
    });
    i18n.on('languageChanged', appearance);
    window.addEventListener('message', listen);
    timeout();
    setSource(url);
    return () => {
      close();
      off();
      watch();
      observer.disconnect();
      i18n.off('languageChanged', appearance);
      window.removeEventListener('message', listen);
    };
  }, [props.render, props.config, props.sessionId, props.channel, notify]);
  useEffect(appearance, [props.fontSize]);
  useEffect(() => {
    current.current?.postMessage({ type: 'configuration', capabilities: props.capabilities });
  }, [props.capabilities]);
  return source ? (
    <iframe
      ref={frame}
      key={source.hash}
      inert={!props.ready}
      aria-hidden={!props.ready}
      title="舞台"
      className={styles.preview}
      sandbox="allow-scripts allow-same-origin"
      src={source.href}
      onLoad={() => probe.current()}
    />
  ) : null;
}
