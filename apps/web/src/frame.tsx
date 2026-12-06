import { StageFrame } from './frame/StageFrame';
import { ReadingViewport } from '../../../packages/sr-sdk/src/stage/reading-viewport';
import { UIContext, UIState, useBoundState } from '../../../packages/sr-sdk/src/stage/ui-state';
import { stagePackage, defaultStage } from '@sillyrealms/ui-compiler/stage-package';
import {offerFramePort} from './frame/isolated-frame-channel';
import { ErrorNotification, ErrorReporterContext } from '../../../packages/sr-sdk/src/error-notification';
import { NotificationProvider } from './components/ui/Notifications';
import {receiveReadingStyle} from '@sillyrealms/sdk/reading-style-dom';
import '../../../packages/sr-sdk/src/markdown/default.css';
import { FrameReady } from './frame/FrameReady';
import { FrameStartup } from './frame-startup';
import { localOrigin } from './local-origin';
import { listenForWindowErrors } from './window-errors';
import { applyAppearance, applyTheme, builtinTheme, STORY_COLOR_MAP } from './styles/theme';
import './styles/tokens.css';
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
let updatePlugins:((modules:StageRender['modules'])=>void) | undefined;
let releaseUI:(()=>void) | undefined;
function disconnect() {
  releaseUI?.();
  releaseUI = undefined;
  updatePlugins = undefined;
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
  const stores = new Map<string, UIState>();
  function store(owner:string) {
    let state = stores.get(owner);
    if (!state) { state = new UIState(); stores.set(owner,state); }
    return state;
  }
  const aliases = {Stage:SDK.SR.WorldStory,WorldStory:SDK.SR.WorldStory,ReadingPane:ReadingViewport};
  const loader = (modules: StageRender['modules']) =>
    createModuleLoader(
      modules.code,
      modules.errors,
      {
        ...Object.fromEntries(Object.entries(aliases).map(([name,value])=>[stagePackage+'/'+name,{default:value,__esModule:true}])),
        react: React,
        'react-dom/client': ReactDOMClient,
        'react/jsx-runtime': JSXRuntime,
        '@sillyrealms/sdk': SDK,
      },
      (source, module, require) =>
        new Function('module', 'exports', 'require', 'React', source)(module, module.exports, require, React),
      {
        owners: modules.pluginOwners ?? {},
        importedComponent: importedPlugin,
        sdkForPlugin(pluginId) {
          const state = store(pluginId);
          const view = r.pluginView(pluginId);
          return { ...SDK, useSRUIState:<T,>(key:string,initial:T)=>useBoundState(state,key,initial), useSRPlugin: () => view };
        },
      },
      modules.npmBundle,
    );
  // Static imports retain component identity while the package behind them is replaced.
  const imports = new Map<string, React.ComponentType<Record<string,unknown>>>();
  function importedPlugin(id:string) {
    let component = imports.get(id);
    if (!component) {
      const owner = id.slice(0,id.lastIndexOf('/'));
      component = function ImportedPlugin(props) {
        const instance=React.useSyncExternalStore(subscribe,()=>instances[owner]);
        if (!instance) return <ErrorNotification message={'组件不存在：'+id}/>;
        const Imported=pluginLoaders.get(owner)!(id);
        return <Imported key={instance} {...props}/>;
      };
      imports.set(id,component);
    }
    return component;
  }
  const load = loader(payload.modules);
  const worldExtensions = (payload.modules.extensions ?? []).filter(item=>item.owner==='world');
  let extensions = payload.modules.extensions ?? [];
  let instances = payload.modules.instances ?? {};
  const listeners = new Set<()=>void>();
  const subscribe = (listener:()=>void) => { listeners.add(listener); return ()=>{listeners.delete(listener);}; };
  const pluginLoaders = new Map(Object.keys(instances).map(id=>[id,load]));
  updatePlugins = modules => {
    const next = modules.instances ?? {};
    const fresh = loader(modules);
    for (const owner of new Set([...Object.keys(next),...Object.keys(instances)])) {
      if (next[owner]===instances[owner]) continue;
      stores.get(owner)?.close();
      stores.delete(owner);
      pluginLoaders.delete(owner);
      if (next[owner]) pluginLoaders.set(owner,fresh);
    }
    extensions = [...worldExtensions,...(modules.extensions ?? []).filter(item=>!payload.legacyImports?.includes(item.module))];
    instances = next;
    listeners.forEach(listener=>listener());
  };
  releaseUI = () => { for(const state of stores.values()) state.close(); };
  const loadContribution = (id:string) => {
    const owner = id.slice(0,id.lastIndexOf('/'));
    return (pluginLoaders.get(owner) ?? load)(id);
  };
  function LiveStage({children}:{children:React.ReactNode}) {
    const entries = React.useSyncExternalStore(subscribe,()=>extensions);
    return <StageFrame load={loadContribution} store={store} instances={instances} extensions={entries}
      composer={buttons => <PlatformComposer runtime={r} channel={channel} buttons={buttons}/>}>{children}</StageFrame>;
  }
  let Component: React.ComponentType;
  try {
    Component = payload.main === defaultStage ? SDK.SR.WorldStory : load(payload.main) as React.ComponentType;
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
            <UIContext.Provider value={store('world')}>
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
                <LiveStage>
                  <Boundary>
                    <FrameReady startup={initial} onReady={() => channel.postMessage({ type: 'mounted' })}><Component /></FrameReady>
                  </Boundary>
                </LiveStage>
              </StoryContext.Provider>
            </UIContext.Provider>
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
offerFramePort('session-stage', hostOrigin, nonce, channel => {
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
    if (data.type === 'plugins' && runtime) { updatePlugins?.(data.modules); return; }
    if (data.type === 'init' && !runtime) {
      const initial = new FrameStartup();
      startup = initial;
      runtime = new SessionRuntime((method, input, signal) => {
        if (port !== channel) throw Error('SESSION_CLOSED');
        return initial.track(bridge.command(method, input, signal));
      });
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
  };
});
window.addEventListener('pagehide', disconnect);
listenForWindowErrors((event) => report('root-error', event.message || 'stage:frame.runtimeError'));
window.addEventListener('unhandledrejection', (event) =>
  report('root-error', event.reason instanceof Error ? event.reason.message : 'stage:frame.unhandledError')
);
