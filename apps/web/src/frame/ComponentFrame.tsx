import {useCallback, useEffect, useLayoutEffect, useRef, useState} from 'react';
import {useTranslation} from 'react-i18next';
import {ErrorNotice, Loading} from '../app/ui';
import {useNotify} from '../components/ui/Notifications';
import {Modal} from '../components/ui/Modal';
import {currentLocale, i18n} from '../i18n/instance';
import {randomId} from '../random-id';
import {stageURL} from '../stage-url';
import {connectReadingStyle} from '../styles/reading-style';
import {readAppearance} from '../styles/theme-colors';
import {ComponentScopes} from '../stage-host/component-scopes';
import {frameCommands} from '../stage-host/frame-commands';
import {openAndroidLink} from '../transport/android';
import {createPreviewDialogHost} from '../features/worlds/preview-dialog';
import {PREVIEW_FOCUS_EVENT} from '../components/ui/focus-navigation';
import {listenForFrame} from './isolated-frame-channel';
import {documentLink} from './document-link';
import type {FrameRoot} from './frame-contract';

type Props = {
  title: string; className?: string; size?: 'stage' | 'setting'; entry?: string;
  worldId?: string; sessionId?: string; active?: boolean; dialog?: boolean; fontSize?: number;
  deployment: (signal: AbortSignal) => Promise<unknown>;
  prepare: (signal: AbortSignal, refresh: boolean) => Promise<FrameRoot>;
  calibrate?: () => Promise<unknown>;
  onConnect?: (port: MessagePort, owners: Set<string>, signal: AbortSignal, scopes: ComponentScopes) => void;
  onCommandError?: (method: unknown, code: string) => void;
  onReadyChange?: (ready: boolean) => void;
  onFailure?: (error: string) => void;
};

export function ComponentFrame(props: Props) {
  const {t} = useTranslation();
  const notify = useNotify();
  const latest = useRef(props);
  latest.current = props;
  const frame = useRef<HTMLIFrameElement>(null);
  const loaded = useRef<(frame: HTMLIFrameElement) => void>(undefined);
  const sync = useRef<() => void>(undefined);
  const [url,setURL] = useState('');
  const [ready,setReady] = useState(false);
  const [error,setError] = useState('');
  const [height,setHeight] = useState(1);
  const [link,setLink] = useState('');
  const [attempt,retry] = useState(0);
  const {deployment,prepare,sessionId,worldId,size} = props;

  useLayoutEffect(() => {
    const controller = new AbortController();
    const {signal} = controller;
    const nonce = randomId();
    let port: MessagePort | undefined;
    let root: FrameRoot | undefined;
    let initialized = false;
    const owners = new Set<string>();
    const scopes = new ComponentScopes(worldId ?? null,signal);
    setURL(''); setReady(false); setError(''); setLink(''); setHeight(1);
    latest.current.onReadyChange?.(false);
    const fail = (reason: unknown) => {
      if (signal.aborted) return;
      controller.abort();
      const message = reason instanceof Error ? reason.message : String(reason);
      setError(message);
      latest.current.onFailure?.(message);
    };
    const timer = setTimeout(() => fail(size === 'stage' ? 'STAGE_TIMEOUT' : 'errors:loadFailed'), size === 'stage' ? 15000 : 20000);
    const isActive = () => latest.current.active !== false;
    const dialog = createPreviewDialogHost({frame:() => frame.current, enabled:() => !!latest.current.dialog,
      active:isActive, send:message => port?.postMessage(message)});
    const focus = (e: Event) => dialog.focus((e as CustomEvent).detail?.edge);
    const appearance = () => port?.postMessage({type:'appearance', locale:currentLocale(), fontSize:latest.current.fontSize, ...readAppearance()});
    const update = () => {
      if (!port) return;
      appearance();
      port.postMessage({type:'visibility', active:isActive()});
      dialog.sync();
    };
    sync.current = update;
    const observer = new MutationObserver(appearance);
    observer.observe(document.documentElement,{attributes:true,attributeFilter:['style','class','data-theme','data-theme-id']});
    document.addEventListener('sr:appearance-changed',appearance,{signal});
    i18n.on('languageChanged',appearance);
    let disconnectStyle: (() => void) | undefined;
    const init = () => {
      if (!port || !root || initialized || signal.aborted) return;
      initialized = true;
      const modules = root.kind === 'stage' ? root.render.modules : root.kind === 'component' ? root.modules : undefined;
      for (const owner of Object.values(modules?.pluginOwners ?? {})) owners.add(owner);
      disconnectStyle = connectReadingStyle(port);
      update();
      if (root.kind === 'stage') root = {...root, render:{...root.render, componentScopes:scopes.bind(root.render.modules)}};
      if (root.kind === 'component') root = {...root, componentScopes:scopes.bind(root.modules)};
      port.postMessage({type:'init',root});
      latest.current.onConnect?.(port,owners,signal,scopes);
    };
    function connect(channel: MessagePort) {
      port = channel;
      frame.current?.addEventListener(PREVIEW_FOCUS_EVENT,focus,{signal});
      const dispatch = frameCommands(channel,signal,sessionId ?? null,worldId ?? null,owners,
        latest.current.onCommandError, latest.current.calibrate, scopes);
      channel.onmessage = ({data}) => {
        if (!initialized || !data || signal.aborted || dialog.receive(data)) return;
        if (data.type === 'mounted') {
          clearTimeout(timer);
          setReady(true);
          latest.current.onReadyChange?.(true);
        } else if (data.type === 'root-error') fail(data.error);
        else if (data.type === 'notice-error' || data.type === 'message-error') {
          if (isActive() && typeof data.error === 'string') notify({error:data.error.slice(0,2048)});
        } else if (data.type === 'resize') {
          if (isActive() && Number.isFinite(data.height) && data.height >= 0) {
            const height = Math.ceil(data.height);
            setHeight(size === 'setting' ? Math.max(40,Math.min(800,height)) : Math.max(1,Math.min(100000,height)));
          }
        } else if (data.type === 'document-touch' && root?.kind === 'document' && frame.current && isActive()
            && ['start','move','end','cancel'].includes(data.phase) && [data.id,data.x,data.y,data.time].every(Number.isFinite)) {
          const touch = new CustomEvent('sr:document-touch',{bubbles:true,cancelable:true,detail:data});
          if (!frame.current.dispatchEvent(touch) && data.phase === 'start') {
            channel.postMessage({type:'document-touch-accepted',id:data.id});
          }
        } else if (data.type === 'external-link' && root?.kind === 'document' && isActive() && typeof data.href === 'string') {
          const target = documentLink(data.href,location.href);
          if (target) setLink(target);
        } else void dispatch(data);
      };
      init();
    }
    signal.addEventListener('abort',() => {
      clearTimeout(timer); dialog.dispose(); observer.disconnect(); disconnectStyle?.();
      i18n.off('languageChanged',appearance);
      loaded.current = undefined; sync.current = undefined;
    },{once:true});
    void Promise.resolve().then(() => {signal.throwIfAborted(); return deployment(signal);}).then(config => {
      if (signal.aborted) return;
      const address = stageURL(config,location.origin,nonce);
      loaded.current = listenForFrame({url:address, source:() => frame.current?.contentWindow, signal, onConnect:connect,
        onNavigate:() => { if (size === 'stage') {controller.abort(); retry(n => n+1);} else fail('errors:loadFailed'); }});
      setURL(address.href);
    }).catch(fail);
    void Promise.resolve().then(() => {signal.throwIfAborted(); return prepare(signal,attempt > 0);}).then(value => {root = value; init();}).catch(fail);
    return () => controller.abort();
  },[attempt,deployment,prepare,sessionId,worldId,size,notify]);
  useEffect(() => {sync.current?.();},[props.fontSize,props.active,props.dialog]);
  const onLoad = useCallback((e: React.SyntheticEvent<HTMLIFrameElement>) => loaded.current?.(e.currentTarget),[]);
  if (error) return props.onFailure ? null : <ErrorNotice message={error} onRetry={() => retry(n => n+1)}/>;
  return <>
    {!ready && size !== 'stage' && <Loading/>}
    {url && <iframe ref={frame} key={url} src={url} title={props.title} data-world-component={props.entry}
      className={props.className} sandbox="allow-scripts allow-same-origin" allow="autoplay" inert={!ready}
      aria-hidden={!ready} onLoad={onLoad} style={size === 'stage' ? undefined :
        {display:'block',width:'100%',border:0,height,visibility:ready ? 'visible' : 'hidden'}}/>}
    {link && props.active !== false && <Modal title={t('openExternalLink')} onClose={() => setLink('')}>
      <a href={link} target="_blank" rel="noopener noreferrer" onClick={event => {
        if (import.meta.env.VITE_SR_DESKTOP === 'true' && link.startsWith('mailto:')) {
          event.preventDefault();
          notify({error:'common:unsupportedExternalLink'});
        } else if (import.meta.env.VITE_SR_ANDROID === 'true') {
          event.preventDefault();
          void openAndroidLink(link).catch(reason => notify({error:String(reason)}));
        }
        setLink('');
      }}>{link}</a>
    </Modal>}
  </>;
}
