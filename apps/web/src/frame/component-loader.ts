import {useBoundSession} from '../../../../packages/sr-sdk/src/stage/context';
import type {SessionRuntime} from '../../../../packages/sr-sdk/src/stage/runtime';
import {boundPlugin} from '../../../../packages/sr-sdk/src/stage/component-api';
import {useBoundAssets} from '../../../../packages/sr-sdk/src/stage/asset-write';
import {bindCommandHook, type CommandDirectory} from '../../../../packages/sr-sdk/src/stage/commands';
import React from 'react';
import * as ReactDOMClient from 'react-dom/client';
import * as JSXRuntime from 'react/jsx-runtime';
import * as SDK from '@sillyrealms/sdk';
import type {CompiledComponents} from '@sillyrealms/ui-compiler';
import {createModuleLoader} from '../../../../packages/sr-ui-compiler/src/loader';
import {createBindings} from '../../../../packages/sr-sdk/src/stage/capabilities';
import type {Command} from '../../../../packages/sr-sdk/src/stage-contract';
import {UIState,useBoundState} from '../../../../packages/sr-sdk/src/stage/ui-state';

function useComponentCapabilities(command:Command, scope?:string) {
  const binding = React.useMemo(() => {
    const life = {controller:new AbortController()};
    return {life, capabilities:createBindings(command,scope,undefined,() => life.controller.signal)};
  }, [command,scope]);
  React.useLayoutEffect(() => {
    if (binding.life.controller.signal.aborted) binding.life.controller = new AbortController();
    return () => binding.life.controller.abort();
  },[binding]);
  return binding.capabilities;
}

export function componentLoader(modules:CompiledComponents,command:Command,store:(owner:string)=>UIState,
  importedPlugin?:(id:string)=>unknown, scopes:Record<string,string> = {}, session?:{worldId:string; commands:CommandDirectory;runtime:SessionRuntime}) {
  return createModuleLoader(
      modules.code,
      modules.errors,
      {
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
        sdkForComponent(sdk,id) {
          const plugin = Object.hasOwn(modules.pluginOwners ?? {}, id) ? modules.pluginOwners?.[id] : undefined;
          const view = plugin && scopes[id] ? boundPlugin(command, scopes[id]) : undefined;
          const useSRCommand = session ? bindCommandHook(session.commands,
            plugin ? {kind:'plugin',id:plugin} : {kind:'world',id:session.worldId},
            (_commandId, signal) => {
              const {command:bound,lifetime,...methods} = createBindings(command,scopes[id],{signal});
              return {...methods,session:session.runtime.session(bound,scopes[id],lifetime)};
            }
          ) : SDK.useSRCommand;
          return {...sdk as typeof SDK, useSRPlugin: view ? () => view : SDK.useSRPlugin,
            useSRCapabilities: () => useComponentCapabilities(command,scopes[id]).capabilities,
            useSRAgent: () => useComponentCapabilities(command,scopes[id]).agent,
            useSRModels: () => useComponentCapabilities(command,scopes[id]).models,
            useSRSession: () => useBoundSession(useComponentCapabilities(command,scopes[id]),scopes[id]),
            useSRAssets: () => useBoundAssets(command, scopes[id]), useSRCommand};
        },
        sdkForPlugin(pluginId) {
          const state = store(pluginId);
          return { ...SDK, useSRUIState:<T,>(key:string,initial:T)=>useBoundState(state,key,initial) };
        },
      },
      modules.npmBundle,
    );
}

export function componentStores() {
  const stores = new Map<string,UIState>();
  return (owner:string) => {
    let store = stores.get(owner);
    if (!store) { store = new UIState(); stores.set(owner,store); }
    return store;
  };
}
