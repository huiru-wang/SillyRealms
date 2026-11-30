import type { CharacterReference } from '@sillyrealms/sdk/character-reference';

export type CharacterRecord = {
  id: string; name: string; avatar?: string; content?: string;
  sprites: { id: string; description: string }[];
};

function select<T extends { id: string }>(items: ReadonlyMap<string, T>, selection: CharacterReference['characters'], project: (item: T) => unknown) {
  if (selection.ids === '*') return Array.from(items.values(), project);
  if (!selection.multiple) {
    const item = items.get(selection.ids[0]!);
    return item === undefined ? undefined : project(item);
  }
  return selection.ids.filter(id => items.has(id)).map(id => project(items.get(id)!));
}

export function readCharacterVariable(ref: CharacterReference, characters: ReadonlyMap<string, CharacterRecord>): string {
  const value = select(characters, ref.characters, character => {
    if (!ref.field) return character;
    if (!ref.sprites) return character[ref.field];
    const sprites = new Map(character.sprites.map(sprite => [sprite.id, sprite]));
    return select(sprites, ref.sprites, sprite => ref.spriteField ? sprite[ref.spriteField] : sprite);
  });
  return value === undefined ? '' : typeof value === 'string' ? value : JSON.stringify(value, null, 4);
}
