import { capabilityEnabled, type NarrativePresetConfig } from '../../modules/presets/service.js';
import type { CharacterSpriteCatalogItem } from '../../modules/worlds/service.js';
import type { NarrativeMaterials } from './stages/materials/index.js';

export type ContextCapabilities = {
  worldState: boolean;
  stateUpdate: boolean;
  stateUpdateNotes: boolean;
  actionSuggestions: boolean;
  characterSprite: boolean;
};

/** Past updates remain useful with read-only facts; a new update also requires message roots. */
export function resolveContextCapabilities(
  config: NarrativePresetConfig, materials: NarrativeMaterials, catalog: readonly CharacterSpriteCatalogItem[],
): ContextCapabilities {
  const update = capabilityEnabled(config, 'stateUpdate');
  const hasState = Object.values(materials.records).some(rows => rows.length > 0);
  return {
    worldState: hasState,
    stateUpdateNotes: update && hasState,
    stateUpdate: update && materials.activeRoots.length > 0,
    actionSuggestions: capabilityEnabled(config, 'actionSuggestions'),
    characterSprite: capabilityEnabled(config, 'characterSprite') && catalog.length > 0,
  };
}
