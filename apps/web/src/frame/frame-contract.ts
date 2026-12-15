import type {StageSessionConfig} from '@sillyrealms/sdk';
import {isStageSessionConfig} from '../features/sessions/runtime-config.ts';
import type {CompiledComponents} from '@sillyrealms/ui-compiler';
import type {WorldInfo} from '../../../../packages/sr-sdk/src/stage/context';
import type {StageRender} from '../stage-host/StageHost';

export type FrameRoot =
  | {kind: 'component'; componentScopes?: Record<string,string>; modules: CompiledComponents; entry: string; world?: WorldInfo; assetBaseUrl?: string | null}
  | {kind: 'document'; content: string; assetBaseUrl: string | null; showStyleWarning: boolean}
  | {kind: 'stage'; render: StageRender; connected: boolean; runtimeConfig: StageSessionConfig | null};

function stringMap(value: unknown) {
  return !!value && typeof value === 'object' && !Array.isArray(value)
    && Object.values(value).every(item => typeof item === 'string');
}
function hasModules(modules?: StageRender['modules']) {
  return !!modules && stringMap(modules.code) && stringMap(modules.errors)
    && (modules.messageRules === undefined || Array.isArray(modules.messageRules))
    && (modules.pluginOwners === undefined || stringMap(modules.pluginOwners));
}
function hasWorld(world?: WorldInfo) {
  return !!world && typeof world.id === 'string' && !!world.id && typeof world.name === 'string'
    && Array.isArray(world.characters) && Array.isArray(world.resources);
}
function nullableString(value: unknown) { return value === null || typeof value === 'string'; }

export function isFrameRoot(input: unknown): input is FrameRoot {
  if (!input || typeof input !== 'object') return false;
  const root = input as FrameRoot;
  switch (root.kind) {
    case 'stage':
      return typeof root.connected === 'boolean' && typeof root.render?.main === 'string'
        && (root.runtimeConfig === null || (root.connected && isStageSessionConfig(root.runtimeConfig)))
        && hasWorld(root.render.world) && hasModules(root.render.modules) && Array.isArray(root.render.rules)
        && Array.isArray(root.render.imports) && root.render.imports.every(id => typeof id === 'string')
        && Number.isSafeInteger(root.render.catalogRevision) && typeof root.render.debug === 'boolean'
        && nullableString(root.render.assetBaseUrl);
    case 'component':
      return typeof root.entry === 'string' && !!root.entry && hasModules(root.modules)
        && (root.world === undefined || hasWorld(root.world))
        && (root.assetBaseUrl === undefined || nullableString(root.assetBaseUrl));
    case 'document':
      return typeof root.content === 'string' && typeof root.showStyleWarning === 'boolean'
        && nullableString(root.assetBaseUrl);
    default: return false;
  }
}
