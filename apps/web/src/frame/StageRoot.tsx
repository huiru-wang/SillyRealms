import {isStageSessionConfig} from '../features/sessions/runtime-config';
import {CommandDirectory} from '../../../../packages/sr-sdk/src/stage/commands';
import { StageFrame } from './StageFrame';
import {componentLoader} from './component-loader';
import { UIContext, UIState } from '../../../../packages/sr-sdk/src/stage/ui-state';
import { defaultStage } from '@sillyrealms/ui-compiler/stage-package';
import { FrameStartup } from '../frame-startup';
import '../styles/buttons.css';
import React from 'react';
import '@tailwindcss/browser';
import * as SDK from '@sillyrealms/sdk';
import { RuntimeContext, WorldContext } from '../../../../packages/sr-sdk/src/stage/context';
import { SRAssetProvider } from '../../../../packages/sr-sdk/src/asset-context';
import { SessionRuntime } from '../../../../packages/sr-sdk/src/stage/runtime';
import {
  StoryContext,
  type MessageComponent,
  type MessageMatch,
  type MessageRule,
} from '../../../../packages/sr-sdk/src/story-context';
import { MessageMatcher } from '../message-matcher';
import { PlatformComposer } from './PlatformComposer';
import type { StageRender } from '../stage-host/StageHost';
import '../frame.css';
import '../../../../packages/sr-sdk/src/message-body.css';

import { ErrorNotification } from '../../../../packages/sr-sdk/src/error-notification';
import type {Command} from '../../../../packages/sr-sdk/src/stage-contract';

export function stageRoot(payload: StageRender, connected: boolean, initial: FrameStartup, channel: MessagePort, command: Command, runtimeConfig: SDK.StageSessionConfig | null) {
  const r = new SessionRuntime(command, signal => command('session.calibrate', {}, signal));
  const matcher = new MessageMatcher();
  const calibrated = initial.hold();
  const unwatch = r.watch(() => {
    if (r.status !== 'unknown') { unwatch(); calibrated(); }
  });
  r.connection(connected);
  r.updateConfig(runtimeConfig);
  const report = (type: string, error: string, component: string) => channel.postMessage({type,error,component});
  const stores = new Map<string, UIState>();
  function store(owner:string) {
    let state = stores.get(owner);
    if (!state) { state = new UIState(); stores.set(owner,state); }
    return state;
  }
  const commands = new CommandDirectory();
  const loader = (modules:StageRender['modules'], scopes?:Record<string,string>) => componentLoader(modules,r.command,store,importedPlugin,scopes,{worldId:payload.world.id,commands,runtime:r});
  // Static imports retain component identity while the package behind them is replaced.
  const imports = new Map<string, React.ComponentType<Record<string,unknown>>>();
  function importedPlugin(id:string) {
    let component = imports.get(id);
    if (!component) {
      const owner = id.slice(0,id.lastIndexOf('/'));
      component = function ImportedPlugin(props) {
        const current = React.useSyncExternalStore(subscribe, () => pluginLoaders.get(id));
        if (!current) return <ErrorNotification message={'组件不存在：'+id}/>;
        const Imported = current(id);
        return <Imported key={instances[owner]} {...props}/>;
      };
      imports.set(id,component);
    }
    return component;
  }
  const load = loader(payload.modules,payload.componentScopes);
  const worldExtensions = (payload.modules.extensions ?? []).filter(item=>item.owner==='world');
  let extensions = payload.modules.extensions ?? [];
  let instances = payload.modules.instances ?? {};
  const listeners = new Set<()=>void>();
  const subscribe = (listener:()=>void) => { listeners.add(listener); return ()=>{listeners.delete(listener);}; };
  let errors = payload.modules.errors;
  const pluginLoaders = new Map(Object.keys(payload.modules.pluginOwners ?? {}).map(id => [id, load]));
  function updatePlugins(modules: StageRender['modules'], scopes:Record<string,string>) {
    const next = modules.instances ?? {};
    const fresh = loader(modules,scopes);
    for (const owner of new Set([...Object.keys(next),...Object.keys(instances)])) {
      if (next[owner]===instances[owner]) continue;
      stores.get(owner)?.close();
      stores.delete(owner);
    }
    const owners = modules.pluginOwners ?? {};
    for (const id of new Set([...Object.keys(owners), ...pluginLoaders.keys()])) {
      const owner = owners[id];
      if (!owner) pluginLoaders.delete(id);
      else if (!pluginLoaders.has(id) || next[owner] !== instances[owner] || errors[id] !== modules.errors[id]) {
        pluginLoaders.set(id, fresh);
      }
    }
    errors = modules.errors;
    extensions = [...worldExtensions,...(modules.extensions ?? [])];
    instances = next;
    story = storyConfiguration(modules.messageRules ?? []);
    listeners.forEach(listener=>listener());
  }
  const loadContribution = (id:string) => (pluginLoaders.get(id) ?? load)(id);
  function LiveStage({children}:{children:React.ReactNode}) {
    const entries = React.useSyncExternalStore(subscribe,()=>extensions);
    return <StageFrame load={loadContribution} store={store} instances={instances} extensions={entries}
      composer={buttons => <PlatformComposer runtime={r} channel={channel} buttons={buttons} commands={commands}/>}>{children}</StageFrame>;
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
  const world = payload.world;
  const worldRules = payload.rules.map(rule => ({...rule, id: JSON.stringify(['world', rule.id])}));
  function storyConfiguration(pluginRules: MessageRule[]) {
    const rules = [...worldRules, ...pluginRules];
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
            const candidate = loadContribution(id) as MessageComponent;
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
    return {
      debug: payload.debug,
      beginMatch: initial.hold,
      components,
      rules,
      match: (text: string, role: 'user' | 'assistant') => matcher.match(text, role, rules) as Promise<{
        matches: MessageMatch[]; warning: boolean;
      }>,
    };
  }
  let story = storyConfiguration(payload.modules.messageRules ?? []);
  function LiveStory({children}: {children: React.ReactNode}) {
    const value = React.useSyncExternalStore(subscribe, () => story);
    return <StoryContext.Provider value={value}>{children}</StoryContext.Provider>;
  }
  const element = (
    <SRAssetProvider baseUrl={payload.assetBaseUrl}>
      <RuntimeContext.Provider value={r}>
        <WorldContext.Provider value={world}>
          <UIContext.Provider value={store('world')}>
            <LiveStory><LiveStage><Component /></LiveStage></LiveStory>
          </UIContext.Provider>
        </WorldContext.Provider>
      </RuntimeContext.Provider>
    </SRAssetProvider>
  );
  return {
    element,
    receive(data: MessageEvent['data']) {
      if (data.type === 'plugins') updatePlugins(data.modules,data.componentScopes);
      else if (data.type === 'session-config') {
        if (data.value === null || isStageSessionConfig(data.value)) r.updateConfig(data.value);
        else {
          r.updateConfig(null);
          report('message-error', 'INVALID_SESSION_CONFIG', 'stage');
        }
      }
      else if (data.type === 'event') r.accept(data.event);
      else if (data.type === 'connection' && r.connected !== data.connected) r.connection(data.connected === true);
    },
    close() {
      unwatch();
      for (const state of stores.values()) state.close();
      commands.close();
      r.close();
      matcher.close();
    },
  };
}
