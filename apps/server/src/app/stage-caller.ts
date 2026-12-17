import type { StageBinding } from '../shared/stage-binding.js';
import type { PluginService } from '../domains/plugins/index.js';
import { AppError } from '../platform/errors.js';

export function resolveStageCaller(
  binding: StageBinding,
  worldId: string,
  plugins: Pick<PluginService, 'requireStagePlugin'>,
) {
  if (binding.kind === 'world') {
    if (binding.worldId !== worldId) throw new AppError('INVALID_REQUEST');
    return { kind: binding.kind, ownerId: worldId, componentId: binding.componentId };
  }
  const plugin = plugins.requireStagePlugin(binding.packageId);
  if (
    plugin.instance !== binding.instance ||
    !plugin.components.some((component) => component.id === binding.componentId)
  )
    throw new AppError('STAGE_PLUGIN_UNAVAILABLE');
  return { kind: binding.kind, ownerId: plugin.manifest.id, componentId: binding.componentId };
}
