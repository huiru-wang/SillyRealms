import { renderProjection, selectById } from './record-selection.js';
import type { CharacterReference } from '@sillyrealms/sdk/character-reference';

export type CharacterRecord = {
  id: string; name: string; avatar?: string; content?: string;
  sprites: { id: string; description: string }[];
};

export function readCharacterVariable(ref: CharacterReference, characters: ReadonlyMap<string, CharacterRecord>): string {
  const value = selectById(characters, ref.characters, character => {
    if (!ref.field) return character;
    if (!ref.sprites) return character[ref.field];
    const sprites = new Map(character.sprites.map(sprite => [sprite.id, sprite]));
    return selectById(sprites, ref.sprites, sprite => ref.spriteField ? sprite[ref.spriteField] : sprite);
  });
  return renderProjection(value);
}
