import { capabilityEnabled, type NarrativePresetConfig } from '../../modules/presets/service.js';
import type { CharacterSpriteCatalogItem } from '../../modules/worlds/service.js';
import type { PreparedState } from './stages/materials/state-material.js';

export type ContextCapabilities = {
  allowedStateUpdateRoots: string[];
  stateUpdateNotes: boolean;
  actionSuggestions: boolean;
  characterSprite: boolean;
};

/** Past updates remain useful with read-only facts; a new update also requires message roots. */
export function resolveContextCapabilities(
  config: NarrativePresetConfig, state: PreparedState, catalog: readonly CharacterSpriteCatalogItem[],
): ContextCapabilities {
  const update = capabilityEnabled(config, 'stateUpdate');
  const hasState = Object.values(state.records).some(rows => rows.length > 0);
  return {
    stateUpdateNotes: update && hasState,
    allowedStateUpdateRoots: update ? state.messageRootsWithValue : [],
    actionSuggestions: capabilityEnabled(config, 'actionSuggestions'),
    characterSprite: capabilityEnabled(config, 'characterSprite') && catalog.length > 0,
  };
}
