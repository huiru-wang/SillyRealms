import React from 'react';
import * as ReactDOMClient from 'react-dom/client';
import * as JSXRuntime from 'react/jsx-runtime';
import * as SDK from '@sillyrealms/sdk';
import type {CompiledComponents} from '@sillyrealms/ui-compiler';
import {createModuleLoader} from '../../../../packages/sr-ui-compiler/src/loader';
import {pluginView} from '../../../../packages/sr-sdk/src/stage/component-api';
import type {Command} from '../../../../packages/sr-sdk/src/stage-contract';
import {UIState,useBoundState} from '../../../../packages/sr-sdk/src/stage/ui-state';

export function componentLoader(modules:CompiledComponents,command:Command,store:(owner:string)=>UIState,
  importedPlugin?:(id:string)=>unknown) {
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
        sdkForPlugin(pluginId) {
          const state = store(pluginId);
          const view = pluginView(command,pluginId);
          return { ...SDK, useSRUIState:<T,>(key:string,initial:T)=>useBoundState(state,key,initial), useSRPlugin: () => view };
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
