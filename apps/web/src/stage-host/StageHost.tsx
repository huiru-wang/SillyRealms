import {listenForFrame} from '../frame/isolated-frame-channel';
import {connectReadingStyle} from '../styles/reading-style';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { currentLocale, i18n } from '../i18n/instance';
import { readAppearance } from '../styles/theme';
import { stageURL } from '../stage-url';
import { randomId } from '../random-id';
import type { SessionChannel } from '../transport/session-events';
import type { WorldInfo } from '../../../../packages/sr-sdk/src/stage/context';
import type { StageWorld } from '../features/worlds/stage-world';
import { sessionOperations } from './commands';
import { ApiError } from '../api';
import { useNotify } from '../components/ui/Notifications';
import { notifySessionCommandError } from '../features/sessions/session-error-notices';
import styles from '../features/sessions/Sessions.module.css';

import {deliverSpeech} from './tts';
import {VoiceControl} from './VoiceControl';

export type StageRender = {
  world: WorldInfo;
  modules: StageWorld['modules'];
  main: string;
  rescue?: boolean;
  legacyImports?:string[];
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
  const [voicePort, setVoicePort] = useState<MessagePort|null>(null);
  const [source, setSource] = useState<URL | null>(null);
  const [revision, restart] = useState(0);
  const loaded = useRef<((frame: HTMLIFrameElement) => void) | undefined>(undefined);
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
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const pending = new Map<number, AbortController>();
    let disconnectStyle: (() => void) | undefined;
    const close = () => {
      disconnectStyle?.();
      controller.abort();
      refresh?.abort();
      current.current = null;
      setVoicePort(null);
      clearTimeout(timer);
      for (const ac of pending.values()) ac.abort();
      pending.clear();
    };
    function fail(message: string) {
      close();
      latest.current.onFailure(message);
    }
    const pluginIds = new Set(Object.values(props.render.modules.pluginOwners ?? {}));
    let refresh:AbortController | undefined;
    let instances = JSON.stringify(props.render.modules.instances ?? {});
    async function refreshPlugins() {
      const port = current.current;
      if (!port || props.render.rescue) return;
      refresh?.abort();
      const request = new AbortController();
      refresh = request;
      try {
        const {loadStagePackage} = await import('../features/worlds/stage-package');
        const modules = await loadStagePackage(request.signal);
        if (request.signal.aborted || current.current !== port) return;
        const next = JSON.stringify(modules.instances ?? {});
        if (instances === next) return;
        instances = next;
        pluginIds.clear();
        for (const owner of Object.values(modules.pluginOwners ?? {})) pluginIds.add(owner);
        port.postMessage({type:'plugins',modules});
      } catch (reason) {
        if (!request.signal.aborted && current.current===port) notify({error:String(reason)});
      }
    }
    function connect(port1: MessagePort) {
      current.current = port1;
      setVoicePort(port1);

      const ops = sessionOperations(props.sessionId, props.render.world.id, undefined, pluginIds);
      port1.onmessage = async ({ data }) => {
        if (current.current !== port1 || !data || typeof data !== 'object') return;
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
          fail(String(data.error));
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
          const maxBytes = (data.method === 'tts.synthesize' ? 15 : 2) * 1024 * 1024;
          if (pending.size > 100 || new TextEncoder().encode(JSON.stringify(data)).byteLength > maxBytes)
            throw Error('REQUEST_LIMIT');
          if (data.method === 'tts.synthesize') {
            const timeout = setTimeout(() => ac.abort(), 125_000);
            try {
              await deliverSpeech(props.sessionId, data.data, ac, (result, transfer = []) => {
                port1.postMessage({type: 'response', id: data.id, data: result}, transfer);
              });
            } finally { clearTimeout(timeout); }
            return;
          }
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
      disconnectStyle = connectReadingStyle(port1);
      appearance();
      port1.postMessage({type: 'init', render: props.render, connected: props.channel.connected});
      void refreshPlugins();
    }
    loaded.current = listenForFrame({
      surface: 'session-stage', url, source: () => frame.current?.contentWindow,
      signal: controller.signal, onConnect: connect,
      onNavigate: () => {
        close();
        latest.current.onReadyChange(false);
        restart(value => value + 1);
      },
    });
    const off = props.channel.subscribeStage((event) => {
      if(event.event === 'plugins.catalog.updated') void refreshPlugins();
      current.current?.postMessage({ type: 'event', event });
    });
    const watch = props.channel.watch(() => {
      current.current?.postMessage({ type: 'connection', connected: props.channel.connected });
      if (props.channel.connected) void refreshPlugins();
    });
    const observer = new MutationObserver(appearance);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['style', 'class', 'data-theme', 'data-theme-id'],
    });
    i18n.on('languageChanged', appearance);
    timer = setTimeout(() => fail('STAGE_TIMEOUT'), 15000);
    setSource(url);
    return () => {
      close();
      off();
      watch();
      observer.disconnect();
      i18n.off('languageChanged', appearance);
      loaded.current = undefined;
    };
  }, [props.render, props.config, props.sessionId, props.channel, notify, revision]);
  useEffect(appearance, [props.fontSize]);

  return source ? (
    <><iframe
      ref={frame}
      key={source.hash}
      inert={!props.ready}
      aria-hidden={!props.ready}
      title="舞台"
      className={styles.preview}
      allow="autoplay"
      sandbox="allow-scripts allow-same-origin"
      src={source.href}
      onLoad={event => loaded.current?.(event.currentTarget)}
    />{voicePort && <VoiceControl key={source.hash} port={voicePort} ready={props.ready}/>}</>
  ) : null;
}
