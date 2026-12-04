import { ErrorNotification, ErrorReporterContext } from '../../../packages/sr-sdk/src/error-notification';
import { NotificationProvider } from './components/ui/Notifications';
import {receiveReadingStyle} from '@sillyrealms/sdk/reading-style-dom';
import '../../../packages/sr-sdk/src/markdown/default.css';
import { FrameReady } from './frame/FrameReady';
import { FrameStartup } from './frame-startup';
import { localOrigin } from './local-origin';
import { listenForWindowErrors } from './window-errors';
import { FrameLocale, stageHostOrigin } from './stage-frame-protocol';
import { applyAppearance, applyTheme, builtinTheme } from './styles/theme';
import './styles/tokens.css';
applyTheme(builtinTheme('dark'));
import React from 'react';
import { I18nextProvider, useTranslation } from 'react-i18next';
import { i18n } from './i18n/instance';
import * as ReactDOMClient from 'react-dom/client';
import * as JSXRuntime from 'react/jsx-runtime';
import '@tailwindcss/browser';
import { createModuleLoader } from '../../../packages/sr-ui-compiler/src/loader';
import { WorldContext, worldView } from '../../../packages/sr-sdk/src/stage/context';
import { SRAssetProvider } from '../../../packages/sr-sdk/src/asset-context';
import { useSRWorld, useSRState, SR } from '@sillyrealms/sdk';
import { StageBridge } from './stage-frame-protocol';
import './world-component-frame.css';
import { createPreviewActivity } from './features/worlds/preview-activity';
import { createPreviewDialogFrame } from './features/worlds/preview-dialog';
let port: MessagePort | undefined,
  sequence = 0,
  locale: FrameLocale | undefined;
const bridge = new StageBridge();
const startup = new FrameStartup();
const sdk = Object.freeze({ useSRWorld, useSRState, SR: Object.freeze({ Document: SR.Document }) });
class Boundary extends React.Component<{ children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: Error) {
    port?.postMessage({ type: 'ui-error', message: error.message });
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}
const rootElement = document.getElementById('root')!,
  root = ReactDOMClient.createRoot(rootElement),
  nonce = location.hash.slice(1);
const hostOrigin = stageHostOrigin(
  location.search,
  location.origin,
  import.meta.env.VITE_WEB_ORIGIN ?? localOrigin(location.origin, 5176)
);
function Disconnected() {
  const { t } = useTranslation('stage');
  return <ErrorNotification message={t('preview.notConnected')}/>;
}
if (!hostOrigin || window.parent === window)
  root.render(
    <I18nextProvider i18n={i18n}>
      <NotificationProvider><Disconnected /></NotificationProvider>
    </I18nextProvider>
  );
let lastHeight = 0;
const activity = createPreviewActivity(document);
const dialogKeyboard = createPreviewDialogFrame(
  document,
  (message) => port?.postMessage(message),
  () => activity.active
);
function reportHeight(force = false) {
  if (!activity.active) return;
  const height = Math.ceil(rootElement.getBoundingClientRect().height);
  if (force || height !== lastHeight) {
    lastHeight = height;
    port?.postMessage({ type: 'resize', height });
  }
}
const resize = new ResizeObserver(() => reportHeight());
resize.observe(rootElement);
window.addEventListener('message', (event) => {
  if (
    !hostOrigin ||
    window.parent === window ||
    event.source !== window.parent ||
    event.origin !== hostOrigin ||
    event.data?.nonce !== nonce
  )
    return;
  if (event.data.type === 'sr-world-probe' && !port) {
    window.parent.postMessage({ type: 'sr-world-ready', nonce }, hostOrigin);
    return;
  }
  if (port || event.data.type !== 'sr-world-connect' || !event.ports[0]) return;
  const channel = event.ports[0];
  port = channel;
  bridge.connect(channel);
  const currentLocale = new FrameLocale(async (value) => {
    if (i18n.resolvedLanguage !== value) await i18n.changeLanguage(value);
    if (port === channel) document.documentElement.lang = value;
  });
  locale = currentLocale;
  port.onmessage = ({ data }) => {
    if (!data || typeof data !== 'object') return;
    if (dialogKeyboard.receive(data)) return;
    if (bridge.receive(data)) return;
    if (data.type === 'reading-style') { receiveReadingStyle(data); return; }
    if (data.type === 'appearance') {
      applyAppearance(data);
      void currentLocale.receive(data.locale).catch((error) => {
        if (port === channel)
          channel.postMessage({
            type: 'ui-error',
            message: error instanceof Error ? error.message : String(error),
          });
      });
    } else if (data.type === 'visibility' && typeof data.active === 'boolean') {
      activity.setActive(data.active);
      if (data.active) requestAnimationFrame(() => reportHeight(true));
    } else if (data.type === 'render') {
      currentLocale.render(() => {
        try {
          const load = createModuleLoader(
            data.modules.code,
            data.modules.errors,
            {
              react: React,
              'react-dom/client': ReactDOMClient,
              'react/jsx-runtime': JSXRuntime,
              '@sillyrealms/sdk': sdk,
            },
            (source, module, require) =>
              new Function('module', 'exports', 'require', 'React', source)(module, module.exports, require, React)
          );
          const world = worldView(data.worldInfo, data.assetBaseUrl, data.assetBaseUrl, (paths, options) =>
            startup.track(bridge.command('world.queryGlobal', { paths }, options?.signal))
          );
          const Component = load(data.entry);
          root.render(
            <I18nextProvider i18n={i18n}>
              <Boundary>
                <ErrorReporterContext.Provider value={message => channel.postMessage({ type: 'notice-error', error: message })}>
                <SRAssetProvider baseUrl={data.assetBaseUrl ?? null}>
                  <WorldContext.Provider value={world}>
                    <FrameReady startup={startup} onReady={() => {
                      reportHeight(true);
                      channel.postMessage({ type: 'mounted' });
                    }}><Component /></FrameReady>
                  </WorldContext.Provider>
                </SRAssetProvider>
                </ErrorReporterContext.Provider>
              </Boundary>
            </I18nextProvider>
          );
        } catch (error) {
          port?.postMessage({ type: 'ui-error', message: error instanceof Error ? error.message : String(error) });
        }
      });
    }
  };
  port.start();
  port.postMessage({ type: 'ready' });
});
window.addEventListener('pagehide', () => {
  startup.close();
  locale?.close();
  dialogKeyboard.dispose();
  activity.dispose();
  resize.disconnect();
  bridge.disconnect();
  port?.close();
});
listenForWindowErrors((event) =>
  port?.postMessage({ type: 'ui-error', message: event.message || 'stage:preview.runtimeError' })
);
window.addEventListener('unhandledrejection', (event) =>
  port?.postMessage({
    type: 'ui-error',
    message: event.reason instanceof Error ? event.reason.message : 'stage:preview.unhandledError',
  })
);
