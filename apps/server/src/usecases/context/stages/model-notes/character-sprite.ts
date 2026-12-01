import { readCharacterSpriteOutput } from '../../../../modules/sessions/service.js';
import { serializeNoteJson } from './serialization.js';
import type { ModelNoteSource } from './types.js';

import type { CharacterSpriteCatalogItem } from '../../../../modules/worlds/service.js';

export type SpriteReference = Pick<CharacterSpriteCatalogItem, 'characterId' | 'spriteId' | 'asset'>;
const empty = '<character_sprite></character_sprite>';

export function characterSpriteNotes(catalog: readonly SpriteReference[]): ModelNoteSource {
  const byId = new Map(catalog.map(item => [item.spriteId, item]));
  return {
    source: 'character-sprite',
    build(entry) {
      if (entry.type !== 'message' || entry.role !== 'assistant') return undefined;
      try {
        const result = readCharacterSpriteOutput(entry.capabilities?.characterSprite);
        if (!result || (result.status !== 'success' && result.status !== 'partial_success') || !result.items.length) return empty;
        const selected = result.items.filter(item => {
          const current = byId.get(item.spriteId);
          return current?.characterId === item.characterId && current.asset === item.asset;
        });
        if (!selected.length) return empty;
        const rows = selected.map(({ position, characterId, spriteId }) => serializeNoteJson({ position, characterId, spriteId }));
        return '<character_sprite>\n' + rows.join('\n') + '\n</character_sprite>';
      } catch {
        // A source-level failure must still teach the required empty-block format.
        return empty;
      }
    },
  };
}
