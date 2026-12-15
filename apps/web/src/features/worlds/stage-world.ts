import {defaultStage} from '@sillyrealms/ui-compiler/stage-package';
import { i18n } from '../../i18n/instance.ts';
import type { StagePackage } from './stage-package';
import type { CompiledComponents } from '../../../../../packages/sr-ui-compiler/src/index.js';
import type { MessageRule } from '../../../../../packages/sr-sdk/src/story-types.js';
import { hasWorldUI, type WorldDetail } from './api/worlds.ts';
import { worldAssetBaseUrl } from './resources.ts';
import type { WorldInfo } from '../../../../../packages/sr-sdk/src/stage/context';
export type StageManifest = Pick<WorldDetail, 'id' | 'contentKey' | 'specVersion' | 'ui'> & {
  version: string;
  info: WorldInfo;
};

export type StageWorld = {
  world: StageManifest;
  modules: CompiledComponents;
  main: string | null;
  rules: MessageRule[];
  assetBaseUrl: string | null;
};
export type StageWorldDependencies = {
  origin?: string;
  previous?: StageWorld;
  loadComponents?: (world: StageManifest, signal?: AbortSignal) => Promise<CompiledComponents>;
};
async function loadComponents(world: StageManifest, signal?: AbortSignal) {
  const ui = world.ui;
  const entries = new Set<string>();
  if (ui?.stage_main) entries.add(ui.stage_main);
  for (const slot of ui?.stage_slots ?? []) entries.add(slot.component);
  for (const {replacement} of ui?.message_rules ?? []) {
    if (replacement.type === 'component') entries.add(replacement.component);
  }
  if (!entries.size) return {code:{},errors:{}};
  const {loadComponents:load} = await import('./compile-world-components');
  return load({kind:'stage',world,entries:[...entries]},signal);
}

/** Fetch the stage manifest and keep each component's compilation failure local. */
export async function loadStageWorld(
  world: StageManifest,
  signal?: AbortSignal,
  dependencies: StageWorldDependencies = {}
): Promise<StageWorld> {
  signal?.throwIfAborted();
  if (
    !world ||
    !world.id || !world.contentKey ||
    typeof world.version !== 'string' || world.info?.id !== world.id ||
    !Array.isArray(world.info.characters) || !Array.isArray(world.info.resources) ||
    !hasWorldUI(world)
  )
    throw Error(i18n.t('worlds:invalidWorldResponse'));
  const previous = dependencies.previous;
  if (previous && previous.world.id === world.id && previous.world.contentKey === world.contentKey && previous.world.version === world.version) {
    return { ...previous, world };
  }
  const modules = await (dependencies.loadComponents ?? loadComponents)(world, signal);
  signal?.throwIfAborted();
  const assetBaseUrl = worldAssetBaseUrl(dependencies.origin ?? globalThis.location?.origin, world.id);
  const rules = structuredClone(world.ui?.message_rules ?? []);
  return {
    world,
    modules,
    main: world.ui?.stage_main ?? null,
    rules,
    assetBaseUrl,
  };
}

export function worldInfo(world: WorldDetail) {
  return {
    id: world.id,
    name: world.name,
    characters: world.characters.map(({ id, name, avatar }) => ({ id, name, avatar })),
    resources: (world.resources ?? []).map(({type,items})=>({type,items:items.map(({id,asset})=>({id,asset}))})),
  };
}
export async function loadStageRender(
  world: StageManifest,
  rescue: boolean,
  debug: boolean,
  signal: AbortSignal,
  previous?: StageWorld,
  dependencies: Omit<StageWorldDependencies, 'previous'> & {
    catalogRevision?:number;
    readCatalog?:typeof import('./stage-package').readComponentCatalog;
    loadPackage?: (signal: AbortSignal) => Promise<StagePackage>;
  } = {}
) {
  const catalog = await import('./stage-package.ts');
  const [work, available] = await Promise.all([
    loadStageWorld(world, signal, {
      ...dependencies,
      ...(rescue ? {loadComponents: async () => ({code:{}, errors:{}})} : {}),
      previous: !rescue && previous?.world.id === world.id && !Object.keys(previous.modules.errors).length ? previous : undefined,
    }),
    rescue || dependencies.loadPackage ? undefined : (dependencies.readCatalog ?? catalog.readComponentCatalog)(signal),
  ]);
  const plugins = rescue ? undefined : dependencies.loadPackage ? await dependencies.loadPackage(signal) : await catalog.loadStagePackage(signal,work.modules.imports,true,available,work.rules.length);
  const useDefault = rescue || !work.main;
  const main = useDefault ? defaultStage : work.main!;
  const modules = {
    code:{...work.modules.code,...plugins?.code}, errors:{...work.modules.errors,...plugins?.errors},
    messageRules:plugins?.messageRules ?? [],
    npmBundle:work.modules.npmBundle, pluginOwners:plugins?.pluginOwners, instances:plugins?.instances,
    extensions:rescue ? [] : [
      ...(work.world.ui?.stage_slots ?? []).map(entry => ({...entry, owner:'world',module:entry.component})),
      ...(plugins?.extensions ?? [])
    ]
  };
  signal.throwIfAborted();
  return {
    sources: work,
    key: JSON.stringify([work.world.id, work.world.contentKey, work.world.version, main, rescue]),
    render: {
      world: work.world.info,
      main, rescue, catalogRevision:dependencies.catalogRevision ?? 0,
      modules,
      imports: work.modules.imports ?? [],
      rules: rescue ? [] : work.rules,
      assetBaseUrl: work.assetBaseUrl,
      debug,
    },
  };
}
