import {z} from 'zod';
import type {PluginService} from '../plugins/index.js';
import {AppError} from '../../platform/errors.js';

export const id = z.string().min(1).max(256).refine(value => value.trim() === value);
export const stageBindings = [
  z.strictObject({kind:z.literal('world'), worldId:id, componentId:id}),
  z.strictObject({kind:z.literal('plugin'), packageId:id, instance:id, componentId:id}),
] as const;
export const stageBinding = z.discriminatedUnion('kind', stageBindings);

export type StageBinding = z.infer<typeof stageBinding>;

export function resolveStageCaller(binding: StageBinding, worldId: string,
  plugins: Pick<PluginService,'requireStagePlugin'>) {
  if (binding.kind === 'world') {
    if (binding.worldId !== worldId) throw new AppError('INVALID_REQUEST');
    return {kind:binding.kind, ownerId:worldId, componentId:binding.componentId};
  }
  const plugin = plugins.requireStagePlugin(binding.packageId);
  if (plugin.instance !== binding.instance || !plugin.components.some(component => component.id === binding.componentId))
    throw new AppError('STAGE_PLUGIN_UNAVAILABLE');
  return {kind:binding.kind, ownerId:plugin.manifest.id, componentId:binding.componentId};
}
