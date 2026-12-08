import {defaultStage, worldNpmAsset} from '@sillyrealms/ui-compiler/stage-package';
import { i18n } from '../../i18n/instance.ts';
import type { CompiledComponents } from '../../../../../packages/sr-ui-compiler/src/index.js';
import type { MessageRule } from '../../../../../packages/sr-sdk/src/story-types.js';
import type { WorldDetail } from './api/worlds.js';
import { stateManifest } from '../state/manifest.ts';
import { worldAssetBaseUrl } from './resources.ts';
import type { WorldInfo } from '../../../../../packages/sr-sdk/src/stage/context';
type StageManifest = Pick<WorldDetail, 'id' | 'contentKey' | 'specVersion' | 'components' | 'stageComponent' | 'stageExtensions' | 'messageRender'> & {
  version: string;
  info: WorldInfo;
};

type WorldRequest = <T>(path: string, options?: RequestInit) => Promise<T>;
export type StageWorld = {
  world: StageManifest;
  modules: CompiledComponents;
  main: string | null;
  rules: MessageRule[];
  assetBaseUrl: string | null;
};
export type StageWorldDependencies = {
  request?: WorldRequest;
  origin?: string;
  previous?: StageWorld;
  loadComponents?: (world: StageManifest, signal?: AbortSignal) => Promise<CompiledComponents>;
};
const requestWorld: WorldRequest = async <T>(path: string, options?: RequestInit) =>
  (await import('../../api')).api<T>(path, options);
async function loadComponents(world: StageManifest, signal?: AbortSignal) {
  const [{ compileWorldComponents }, { compileComponents }] = await Promise.all([
    import('./compile-world-components'),
    import('../../../../../packages/sr-ui-compiler/src/index'),
  ]);
  signal?.throwIfAborted();
  return compileWorldComponents(world, sources => compileComponents(sources, true), signal, false);
}

/** Fetch the stage manifest and keep each component's compilation failure local. */
export async function loadStageWorld(
  worldId: string,
  signal?: AbortSignal,
  dependencies: StageWorldDependencies = {}
): Promise<StageWorld> {
  signal?.throwIfAborted();
  const response = await (dependencies.request ?? requestWorld)<{ item: StageManifest }>(
    'v1/worlds/' + encodeURIComponent(worldId) + '/stage',
    { signal }
  );
  signal?.throwIfAborted();
  const world = response?.item;
  if (
    !world ||
    world.id !== worldId ||
    typeof world.version !== 'string' || world.info?.id !== worldId ||
    !Array.isArray(world.info.characters) || !Array.isArray(world.info.resources) ||
    (world.components !== null && !Array.isArray(world.components))
  )
    throw Error(i18n.t('worlds:invalidWorldResponse'));
  const previous = dependencies.previous;
  if (previous && previous.world.id === world.id && previous.world.contentKey === world.contentKey && previous.world.version === world.version) {
    return { ...previous, world };
  }
  const modules = await (dependencies.loadComponents ?? loadComponents)(world, signal);
  signal?.throwIfAborted();
  const assetBaseUrl = worldAssetBaseUrl(dependencies.origin ?? globalThis.location?.origin, world.id);
  if (modules.npmUsers?.length) {
    try {
      const response = await fetch(new URL(worldNpmAsset, assetBaseUrl!), {signal, cache:'no-store'});
      if (!response.ok) throw Error('HTTP ' + response.status);
      modules.npmBundle = await response.text();
    } catch (error) {
      signal?.throwIfAborted();
      for (const id of modules.npmUsers) modules.errors[id] = '加载世界卡 npm 依赖失败：' + String(error);
    }
  }
  const rendering =
    world.messageRender && typeof world.messageRender === 'object'
      ? (world.messageRender as { rules?: unknown })
      : null;
  const rules = Array.isArray(rendering?.rules) ? (structuredClone(rendering.rules) as MessageRule[]) : [];
  return {
    world,
    modules,
    main: world.stageComponent ?? null,
    rules,
    assetBaseUrl,
  };
}

export function worldInfo(world: WorldDetail) {
  const scopes = stateManifest(world.stateDefinition).scopes;
  return {
    id: world.id,
    name: world.name,
    characters: world.characters.map(({ id, name, avatar }) => ({ id, name, avatar })),
    resources: [],
    stateRoots: {
      global: Object.keys(scopes.global ?? {}),
      session: Object.keys(scopes.session ?? {}),
      run: Object.keys(scopes.run ?? {}),
    },
  };
}
export async function loadStageRender(
  worldId: string,
  rescue: boolean,
  debug: boolean,
  signal: AbortSignal,
  previous?: StageWorld,
  dependencies: Omit<StageWorldDependencies, 'previous'> & {
    loadPackage?: (signal: AbortSignal) => Promise<CompiledComponents>;
  } = {}
) {
  const work = await loadStageWorld(worldId, signal, {
    ...dependencies,
    ...(rescue ? {loadComponents:async()=>({code:{},errors:{}})} : {}),
    previous: !rescue && previous?.world.id === worldId && !Object.keys(previous.modules.errors).length ? previous : undefined,
  });
  const useDefault = rescue || !work.main;
  const main = useDefault ? defaultStage : work.main!;
  const plugins = rescue ? undefined : await (dependencies.loadPackage ??
    (await import('./stage-package')).loadStagePackage)(signal);
  const legacyImports = work.world.specVersion==='0.5' ? work.modules.imports : undefined;
  const modules = {
    code:{...work.modules.code,...plugins?.code}, errors:{...work.modules.errors,...plugins?.errors},
    npmBundle:work.modules.npmBundle, pluginOwners:plugins?.pluginOwners, instances:plugins?.instances,
    extensions:rescue ? [] : [
      ...(work.world.stageExtensions ?? []).map(entry => ({...entry, owner:'world',module:entry.component})),
      ...(plugins?.extensions ?? []).filter(item=>!legacyImports?.includes(item.module))
    ]
  };
  signal.throwIfAborted();
  return {
    sources: work,
    key: JSON.stringify([work.world.id, work.world.contentKey, work.world.version, main, rescue]),
    render: {
      world: work.world.info,
      main, rescue, legacyImports,
      modules,
      rules: rescue ? [] : work.rules,
      assetBaseUrl: work.assetBaseUrl,
      stageBaseUrl: useDefault ? null : work.assetBaseUrl,
      debug,
    },
  };
}
