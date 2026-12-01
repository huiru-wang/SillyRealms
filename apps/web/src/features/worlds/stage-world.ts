import {defaultStage} from '@sillyrealms/ui-compiler/stage-package';
import { i18n } from '../../i18n/instance.ts';
import type { CompiledComponents } from '../../../../../packages/sr-ui-compiler/src/index.js';
import type { MessageRule } from '../../../../../packages/sr-sdk/src/story-types.js';
import type { WorldDetail } from './api/worlds.js';
import { stateManifest, type StateManifest } from '../state/manifest.ts';
import { worldAssetBaseUrl } from './resources.ts';
import { previewContentIdentity } from './preview-cache.ts';

type WorldRequest = <T>(path: string, options?: RequestInit) => Promise<T>;
export type StageWorld = {
  world: WorldDetail;
  modules: CompiledComponents;
  main: string | null;
  rules: MessageRule[];
  state: StateManifest;
  assetBaseUrl: string | null;
};
export type StageWorldDependencies = {
  request?: WorldRequest;
  origin?: string;
  previous?: StageWorld;
  loadComponents?: (world: WorldDetail, signal?: AbortSignal) => Promise<CompiledComponents>;
};
const requestWorld: WorldRequest = async <T>(path: string, options?: RequestInit) =>
  (await import('../../api')).api<T>(path, options);
async function loadComponents(world: WorldDetail, signal?: AbortSignal) {
  const [{ compileWorldComponents }, { compileComponents }] = await Promise.all([
    import('./compile-world-components'),
    import('../../../../../packages/sr-ui-compiler/src/index'),
  ]);
  signal?.throwIfAborted();
  return compileWorldComponents(world, compileComponents, signal);
}

/** Fetch the current V2 domain object and keep each component's compilation failure local. */
export async function loadStageWorld(
  worldId: string,
  signal?: AbortSignal,
  dependencies: StageWorldDependencies = {}
): Promise<StageWorld> {
  signal?.throwIfAborted();
  const response = await (dependencies.request ?? requestWorld)<{ item: WorldDetail }>(
    'v1/worlds/' + encodeURIComponent(worldId),
    { signal }
  );
  signal?.throwIfAborted();
  const world = response?.item;
  if (
    !world ||
    world.id !== worldId ||
    !world.publication ||
    typeof world.publication.release?.version !== 'string' ||
    !Array.isArray(world.characters) ||
    !Array.isArray(world.openings) ||
    (world.components !== null && !Array.isArray(world.components))
  )
    throw Error(i18n.t('worlds:invalidWorldResponse'));
  const previous = dependencies.previous;
  if (previous && previewContentIdentity(previous.world) === previewContentIdentity(world)) {
    return { ...previous, world };
  }
  const modules = await (dependencies.loadComponents ?? loadComponents)(world, signal);
  signal?.throwIfAborted();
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
    state: stateManifest(world.stateDefinition),
    assetBaseUrl: worldAssetBaseUrl(dependencies.origin ?? globalThis.location?.origin, world.id),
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
      message: Object.keys(scopes.message ?? {}),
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
    previous: previous?.world.id === worldId && !Object.keys(previous.modules.errors).length ? previous : undefined,
  });
  const useDefault = rescue || !work.main;
  const main = useDefault ? defaultStage : work.main!;
  let modules = work.modules;
  if (useDefault && !Object.hasOwn(modules.code, defaultStage)) {
    const library = dependencies.loadPackage
      ? await dependencies.loadPackage(signal)
      : await (await import('./stage-package')).loadStagePackage(signal);
    modules = { code: { ...work.modules.code, ...library.code }, errors: { ...work.modules.errors, ...library.errors } };
  }
  signal.throwIfAborted();
  return {
    sources: { ...work, modules },
    key: JSON.stringify([work.world.id, work.world.publication.release.version, main, rescue]),
    render: {
      world: {
        ...worldInfo(work.world),
        resources: (work.world.resources ?? []).map(r => r.type === 'sprite'
          ? { id: r.id, type: r.type, asset: r.asset, characterId: r.characterId }
          : { id: r.id, type: r.type, asset: r.asset }),
      },
      main,
      modules,
      rules: rescue ? [] : work.rules,
      assetBaseUrl: work.assetBaseUrl,
      stageBaseUrl: useDefault ? null : work.assetBaseUrl,
      debug,
    },
  };
}
