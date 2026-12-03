import { ErrorNotification, ErrorReporterContext } from '../../../packages/sr-sdk/src/error-notification';
import { NotificationProvider } from './components/ui/Notifications';
import {receiveReadingStyle} from '@sillyrealms/sdk/reading-style-dom';
import '../../../packages/sr-sdk/src/markdown/default.css';
import { FrameReady } from './frame/FrameReady';
import { FrameStartup } from './frame-startup';
import { localOrigin } from './local-origin';
import { applyAppearance, applyTheme, builtinTheme, STORY_COLOR_MAP } from './styles/theme';
import './styles/tokens.css';
import './styles/themes.css';
import './styles/buttons.css';
applyTheme(builtinTheme('dark'));
import React from 'react';
import { I18nextProvider, useTranslation } from 'react-i18next';
import { applyLocale, i18n } from './i18n/instance';
import { isAppLocale } from '@sillyrealms/sdk/locale';
import { createModuleLoader } from '../../../packages/sr-ui-compiler/src/loader';
import '@tailwindcss/browser';
import * as ReactDOMClient from 'react-dom/client';
import * as JSXRuntime from 'react/jsx-runtime';
import * as SDK from '@sillyrealms/sdk';
import { RuntimeContext, WorldContext, worldView } from '../../../packages/sr-sdk/src/stage/context';
import { SRAssetProvider } from '../../../packages/sr-sdk/src/asset-context';
import { SessionRuntime } from '../../../packages/sr-sdk/src/stage/runtime';
import type { SessionCapabilities } from '../../../packages/sr-sdk/src/stage-contract';
import {
  StoryContext,
  type MessageComponent,
  type MessageMatch,
  type MessageRule,
} from '../../../packages/sr-sdk/src/story-context';
import { MessageMatcher } from './message-matcher';
import { StageBridge, stageHostOrigin } from './stage-frame-protocol';
import { PlatformComposer } from './frame/PlatformComposer';
import type { StageRender } from './stage-host/StageHost';
import './frame.css';
import '../../../packages/sr-sdk/src/message-body.css';

const bridge = new StageBridge();
let runtime: SessionRuntime | undefined;
let startup: FrameStartup | undefined;
let port: MessagePort | undefined, matcher: MessageMatcher | undefined;
const nonce = location.hash.slice(1);
const hostOrigin = stageHostOrigin(
  location.search,
  location.origin,
  import.meta.env.VITE_WEB_ORIGIN ?? localOrigin(location.origin, 5176)
);
const root = ReactDOMClient.createRoot(document.getElementById('root')!);
const report = (type: string, error: string, component?: string) => port?.postMessage({ type, error, component });

function FrameStatus({ message }: { message: string }) {
  const { t } = useTranslation('stage');
  return <ErrorNotification message={t(message)}/>;
}
class Boundary extends React.Component<{ children: React.ReactNode }, { error: boolean }> {
  state = { error: false };
  static getDerivedStateFromError() {
    return { error: true };
  }
  componentDidCatch(error: Error) {
    report('root-error', error.message);
  }
  render() {
    return this.state.error ? null : this.props.children;
  }
}
function disconnect() {
  startup?.close();
  startup = undefined;
  runtime?.close();
  runtime = undefined;
  port = undefined;
  bridge.disconnect();
  matcher?.close();
  matcher = undefined;
}
function appearance(payload: Record<string, any>) {
  if (isAppLocale(payload.locale)) void applyLocale(payload.locale);
  if (applyAppearance(payload)) {
    for (const [target, source] of Object.entries(STORY_COLOR_MAP)) {
      document.documentElement.style.setProperty('--sr-story-' + target, payload.colors['--' + source]);
    }
  }
  if (Number.isInteger(payload.fontSize) && payload.fontSize >= 13 && payload.fontSize <= 21) {
    window.dispatchEvent(new Event('sr:font-size-will-change'));
    document.documentElement.style.setProperty('--sr-story-font-size', payload.fontSize + 'px');
    window.dispatchEvent(new Event('sr:font-size-changed'));
  }
}
function render(payload: StageRender, r: SessionRuntime, initial: FrameStartup, channel: MessagePort) {
  const loader = (modules: StageRender['modules']) =>
    createModuleLoader(
      modules.code,
      modules.errors,
      {
        react: React,
        'react-dom/client': ReactDOMClient,
        'react/jsx-runtime': JSXRuntime,
        '@sillyrealms/sdk': SDK,
      },
      (source, module, require) =>
        new Function('module', 'exports', 'require', 'React', source)(module, module.exports, require, React)
    );
  const load = loader(payload.modules);
  let Component: React.ComponentType;
  try {
    Component = load(payload.main) as React.ComponentType;
  } catch (error) {
    const reason = error;
    Component = () => {
      throw reason;
    };
  }
  const world = worldView(payload.world, payload.assetBaseUrl, payload.stageBaseUrl, (paths, options) =>
    r.state.query({ scope: 'global' }, paths, options)
  );
  const rules: MessageRule[] = payload.rules ?? [];
  const components: Record<string, MessageComponent> = Object.create(null);
  const referenced = new Set(
    rules.flatMap((rule) => (rule.replacement.type === 'component' ? [rule.replacement.component] : []))
  );
  for (const id of referenced) {
    let resolved = false,
      component: MessageComponent | undefined;
    Object.defineProperty(components, id, {
      enumerable: true,
      get() {
        if (resolved) return component;
        resolved = true;
        try {
          const candidate = load(id) as MessageComponent;
          if (
            candidate.srDisplay !== undefined &&
            candidate.srDisplay !== 'inline' &&
            candidate.srDisplay !== 'block'
          )
            throw Error('stage:frame.invalidMessageDisplay');
          component = candidate;
        } catch (error) {
          report('message-error', error instanceof Error ? error.message : String(error), id);
        }
        return component;
      },
    });
  }
  const currentMatcher = matcher!;
  root.render(
    <I18nextProvider i18n={i18n}>
      <ErrorReporterContext.Provider value={message => channel.postMessage({ type: 'notice-error', error: message })}>
      <SRAssetProvider baseUrl={payload.assetBaseUrl}>
        <RuntimeContext.Provider value={r}>
          <WorldContext.Provider value={world}>
            <div className="frame-shell">
              <main className="frame-content">
                <Boundary>
                  <StoryContext.Provider
                    value={{
                      debug: payload.debug,
                      beginMatch: initial.hold,
                      components,
                      rules,
                      match: (text, role) =>
                        currentMatcher.match(text, role, rules) as Promise<{
                          matches: MessageMatch[];
                          warning: boolean;
                        }>,
                    }}
                  >
                    <FrameReady startup={initial} onReady={() => channel.postMessage({ type: 'mounted' })}><Component /></FrameReady>
                  </StoryContext.Provider>
                </Boundary>
              </main>
              <PlatformComposer runtime={r} />
            </div>
          </WorldContext.Provider>
        </RuntimeContext.Provider>
      </SRAssetProvider>
      </ErrorReporterContext.Provider>
    </I18nextProvider>
  );
}

if (!hostOrigin || !nonce || window.parent === window) {
  root.render(
    <I18nextProvider i18n={i18n}>
      <NotificationProvider><FrameStatus message="frame.notConnected" /></NotificationProvider>
    </I18nextProvider>
  );
}
window.addEventListener('message', (event) => {
  if (
    !hostOrigin ||
    !nonce ||
    window.parent === window ||
    event.source !== window.parent ||
    event.origin !== hostOrigin ||
    event.data?.nonce !== nonce
  )
    return;
  if (event.data.type === 'sr-probe') {
    disconnect();
    root.render(null);
    window.parent.postMessage({ type: 'sr-ready', nonce }, hostOrigin);
    return;
  }
  if (event.data.type !== 'sr-connect' || port || !event.ports[0]) return;
  const channel = event.ports[0];
  port = channel;
  bridge.connect(channel);
  matcher = new MessageMatcher();
  channel.onmessage = ({ data }) => {
    if (port !== channel || !data || typeof data !== 'object' || bridge.receive(data)) return;
    if (data.type === 'reading-style') { receiveReadingStyle(data); return; }
    if (data.type === 'appearance') {
      appearance(data);
      return;
    }
    if (data.type === 'init' && !runtime) {
      const initial = new FrameStartup();
      startup = initial;
      runtime = new SessionRuntime((method, input, signal) => {
        if (port !== channel) throw Error('SESSION_CLOSED');
        return initial.track(bridge.command(method, input, signal));
      }, data.capabilities as SessionCapabilities);
      // Story and state components start their first reads when calibration supplies a known status.
      const calibrated = initial.hold();
      const session = runtime;
      const stopWatching = session.watch(() => {
        if (session.status === 'unknown') return;
        stopWatching();
        calibrated();
      });
      runtime.connection(data.connected === true);
      if (!data.connected) void runtime.calibrate();
      try {
        render(data.render, runtime, initial, channel);
      } catch (error) {
        report('root-error', String(error));
      }
    } else if (data.type === 'event') runtime?.accept(data.event);
    else if (data.type === 'connection') runtime?.connection(data.connected === true);
    else if (data.type === 'configuration' && runtime) {
      runtime.capabilities = Object.freeze({ ...data.capabilities });
      runtime.changed();
    }
  };
  channel.start();
  channel.postMessage({ type: 'ready-ack' });
});
window.addEventListener('pagehide', disconnect);
window.addEventListener('error', (event) => report('root-error', event.message || 'stage:frame.runtimeError'));
window.addEventListener('unhandledrejection', (event) =>
  report('root-error', event.reason instanceof Error ? event.reason.message : 'stage:frame.unhandledError')
);
