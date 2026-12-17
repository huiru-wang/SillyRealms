import { ResourceOriginContext } from '../../../packages/sr-sdk/src/asset-context';
import {createRoot} from 'react-dom/client';
import {I18nextProvider} from 'react-i18next';
import {ErrorReporterContext} from '../../../packages/sr-sdk/src/error-notification';
import {receiveReadingStyle} from '@sillyrealms/sdk/reading-style-dom';
import '../../../packages/sr-sdk/src/markdown/default.css';
import {isAppLocale} from '@sillyrealms/sdk/locale';
import type {Command} from '../../../packages/sr-sdk/src/stage-contract';
import {offerFramePort} from './frame/isolated-frame-channel';
import {isFrameRoot, type FrameRoot} from './frame/frame-contract';
import {CapabilitiesContext} from '../../../packages/sr-sdk/src/stage/context';
import {createCapabilities} from '../../../packages/sr-sdk/src/stage/capabilities';
import {FrameReady} from './frame/FrameReady';
import {FrameStartup} from './frame-startup';
import {StageBridge, stageHostOrigin, FrameLocale} from './stage-frame-protocol';
import {localOrigin} from './local-origin';
import {applyLocale, i18n} from './i18n/instance';
import {applyAppearance, applyTheme, builtinTheme, STORY_COLOR_MAP} from './styles/theme';
import {createPreviewActivity} from './features/worlds/preview-activity';
import {createPreviewDialogFrame} from './features/worlds/preview-dialog';
import {listenForWindowErrors} from './window-errors';
import './styles/tokens.css';

applyTheme(builtinTheme('dark'));
const element = document.getElementById('root')!;
const host = stageHostOrigin(location.search, location.origin, import.meta.env.VITE_WEB_ORIGIN ?? localOrigin(location.origin, 5176));
if (!host || !location.hash.slice(1) || window.parent === window) element.textContent = i18n.t('stage:frame.notConnected');

offerFramePort(host, location.hash.slice(1), channel => {
  const bridge = new StageBridge();
  bridge.connect(channel);
  const startup = new FrameStartup();
  const lifetime = new AbortController();
  const locale = new FrameLocale(applyLocale);
  const command: Command = <T,>(method: string, data: object, signal?: AbortSignal, onAccepted?: Parameters<Command>[3], onEvent?: Parameters<Command>[4]) => {
    const result = bridge.command<T>(method, data, signal, onAccepted, onEvent);
    return method === 'agent.execute' || method === 'thread.run' || method === 'runs.start' || method === 'capabilities.tts' || method === 'capabilities.generateImages' || method === 'assets.write' ? result : startup.track(result);
  };
  const capabilities = createCapabilities(command);
  const fail = (reason: unknown) => channel.postMessage({type:'root-error', error:reason instanceof Error ? reason.message : String(reason)});
  const root = createRoot(element, {onUncaughtError:fail});
  let initialized = false;
  let stage: ReturnType<typeof import('./frame/StageRoot').stageRoot> | undefined;
  const queued: MessageEvent['data'][] = [];
  let stageLoading = false;
  let activity: ReturnType<typeof createPreviewActivity> | undefined;
  let keyboard: ReturnType<typeof createPreviewDialogFrame> | undefined;
  let visible = true;
  let lastHeight = 0;
  function reportHeight(force = false) {
    if (!activity?.active) return;
    const height = Math.ceil(Math.max(element.getBoundingClientRect().height, element.scrollHeight));
    if (force || lastHeight !== height) channel.postMessage({type:'resize', height});
    lastHeight = height;
  }
  const resize = new ResizeObserver(() => reportHeight());
  async function mount(spec: FrameRoot) {
    let child;
    if (spec.kind === 'stage') {
      const {stageRoot} = await import('./frame/StageRoot');
      if (lifetime.signal.aborted) return;
      stage = stageRoot(spec.render, spec.connected, startup, channel, command, spec.runtimeConfig);
      child = stage.element;
      queued.splice(0).forEach(message => stage?.receive(message));
      stageLoading = false;
    } else {
      if (spec.kind === 'document') {
        const {documentRoot} = await import('./frame/DocumentRoot');
        if (lifetime.signal.aborted) return;
        child = documentRoot(spec,channel,lifetime.signal);
      } else {
        const {componentRoot} = await import('./frame/ComponentRoot');
        if (lifetime.signal.aborted) return;
        child = componentRoot(spec,command);
      }
      activity = createPreviewActivity(document);
      activity.setActive(visible);
      resize.observe(element);
    }
    root.render(<ResourceOriginContext.Provider value={host}><I18nextProvider i18n={i18n}><ErrorReporterContext.Provider value={error => channel.postMessage({type:'notice-error', error})}>
      <CapabilitiesContext.Provider value={capabilities}><FrameReady startup={startup} onReady={() => {reportHeight(true); channel.postMessage({type:'mounted'});}}>{child}</FrameReady></CapabilitiesContext.Provider>
    </ErrorReporterContext.Provider></I18nextProvider></ResourceOriginContext.Provider>);
  }
  keyboard = createPreviewDialogFrame(document, message => channel.postMessage(message), () => visible);
  channel.onmessage = ({data}) => {
    if (!data || lifetime.signal.aborted || bridge.receive(data) || keyboard?.receive(data)) return;
    if (data.type === 'init') {
      if (initialized || !isFrameRoot(data.root)) { fail('INVALID_FRAME_INIT'); return; }
      initialized = true;
      stageLoading = data.root.kind === 'stage';
      document.documentElement.dataset.frameRoot = data.root.kind;
      element.setAttribute('data-sr-theme-surface','');
      locale.render(() => { void mount(data.root).catch(fail); });
    } else if (data.type === 'appearance') {
      if (!isAppLocale(data.locale) || !applyAppearance(data)) { fail('INVALID_FRAME_APPEARANCE'); return; }
      for (const [target,source] of Object.entries(STORY_COLOR_MAP))
        document.documentElement.style.setProperty('--sr-story-'+target, data.colors['--'+source]);
      if (Number.isInteger(data.fontSize) && data.fontSize >= 13 && data.fontSize <= 21) {
        window.dispatchEvent(new Event('sr:font-size-will-change'));
        document.documentElement.style.setProperty('--sr-story-font-size',data.fontSize+'px');
      }
      void locale.receive(data.locale).catch(fail);
    } else if (data.type === 'reading-style') receiveReadingStyle(data);
    else if (data.type === 'visibility') {
      visible = data.active === true;
      activity?.setActive(visible);
      if (visible) requestAnimationFrame(() => reportHeight(true));
    } else if (stage) stage.receive(data);
    else if (stageLoading && ['event','connection','plugins','session-config'].includes(data.type)) queued.push(data);
  };
  const stopErrors = listenForWindowErrors(event => fail(event.message));
  window.addEventListener('unhandledrejection', event => fail(event.reason), {signal:lifetime.signal});
  window.addEventListener('pagehide', () => {
    lifetime.abort();
    stopErrors();
    root.unmount();
    stage?.close();
    keyboard?.dispose();
    resize.disconnect();
    activity?.dispose();
    startup.close();
    locale.close();
    bridge.disconnect();
  }, {once:true});
});
