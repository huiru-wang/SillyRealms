import type { postprocessNodeIds, NarrativePresetConfig } from './schema.js';

/** Capability switches govern runtime data and history notes independently of prompt text. */
export function capabilityEnabled(config: Pick<NarrativePresetConfig, 'nodes'>, id: typeof postprocessNodeIds[number]): boolean {
  return config.nodes.some(node => node.id === id && node.kind === 'postprocess' && node.enabled);
}
