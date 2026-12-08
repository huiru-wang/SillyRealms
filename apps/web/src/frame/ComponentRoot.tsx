import './inline-root.css';
import {componentLoader, componentStores} from './component-loader';
import type {FrameRoot} from './frame-contract';
import type {Command} from '../../../../packages/sr-sdk/src/stage-contract';
import {stateAPI} from '../../../../packages/sr-sdk/src/stage/component-api';
import {UIContext} from '../../../../packages/sr-sdk/src/stage/ui-state';
import {StateContext, WorldContext, worldView} from '../../../../packages/sr-sdk/src/stage/context';
import {SRAssetProvider} from '../../../../packages/sr-sdk/src/asset-context';
import '@tailwindcss/browser';
import '../styles/components.css';

export function componentRoot(root: Extract<FrameRoot,{kind:'component'}>, command: Command) {
  const store = componentStores();
  const Component = componentLoader(root.modules, command, store)(root.entry);
  const base = root.assetBaseUrl ?? null;
  const world = root.world ? worldView(root.world, base, base) : null;
  return <SRAssetProvider baseUrl={base}><WorldContext.Provider value={world}>
    <UIContext.Provider value={store(root.modules.pluginOwners?.[root.entry] ?? 'world')}>
      <StateContext.Provider value={stateAPI(command)}><Component /></StateContext.Provider>
    </UIContext.Provider>
  </WorldContext.Provider></SRAssetProvider>;
}
