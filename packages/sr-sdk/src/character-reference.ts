import { SelectorCursor, type IdSelection } from '@sillyrealms/sdk/id-selector';

const fields = ['id', 'name', 'avatar', 'content', 'sprites'] as const;
type CharacterField = typeof fields[number];
export type CharacterReference = {
  type: 'characters';
  characters: IdSelection;
  field?: CharacterField;
  sprites?: IdSelection;
  spriteField?: 'id' | 'description';
};

export function parseCharacterReference(source: string): CharacterReference {
  const invalid = (): never => { throw new Error("角色路径无效：" + source + "。示例：characters['keeper'].sprites['default'].description"); };
  const cursor = new SelectorCursor(source, invalid);
  if (source.length > 4096 || !cursor.consume('characters')) return invalid();
  const validId = (id: string) => !!id && id === id.trim();
  const characters = cursor.rest ? cursor.selection(validId) : { ids: '*' as const, multiple: true };
  const reference: CharacterReference = { type: 'characters', characters };
  if (!cursor.rest) return reference;
  if (!cursor.consume('.')) return invalid();
  const field = fields.find(name => cursor.consume(name));
  if (!field) return invalid();
  reference.field = field;
  if (!cursor.rest) return reference;
  if (field !== 'sprites') return invalid();
  reference.sprites = cursor.selection(validId);
  if (!cursor.rest) return reference;
  if (!cursor.consume('.') || (cursor.rest !== 'id' && cursor.rest !== 'description')) return invalid();
  reference.spriteField = cursor.rest;
  return reference;
}
