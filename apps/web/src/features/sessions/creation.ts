type PlayableCharacter = {id:string;user_selectable?:boolean};
type OpeningChoice = {id:string;user_character_ids?:readonly string[]};

type WorldSelection = {
  characters: readonly PlayableCharacter[];
  openings: readonly OpeningChoice[];
  defaultPresetId: string|null;
  defaultReplyAssistPresetId: string|null;
  defaultApiModelConfigId: string|null;
};

export function openingCharacters<T extends PlayableCharacter>(characters:readonly T[], opening?:OpeningChoice): T[] {
  if (!opening) return [];
  const playable = characters.filter(character => character.user_selectable);
  if (!opening.user_character_ids) return playable;
  const byId = new Map(playable.map(character => [character.id, character]));
  return opening.user_character_ids.flatMap(id => byId.get(id) ?? []);
}

export function selectOpeningCharacter<T extends PlayableCharacter>(roles:readonly T[], current?:string) {
  return roles.find(role => role.id === current) ?? roles[0];
}

/** A locked selection from the world page must still be valid when the dialog opens. */
export function initialSessionSelection(world:WorldSelection, characterId?:string, openingId?:string) {
  const opening = openingId === undefined
    ? (world.openings.length === 1 ? world.openings[0] : undefined)
    : world.openings.find(item => item.id === openingId);
  const roles = openingCharacters(world.characters, opening);
  const character = characterId === undefined ? roles[0] : roles.find(role => role.id === characterId);
  return {
    opening:opening?.id??'',
    character:character?.id??'',
    preset:world.defaultPresetId??'',
    replyPreset:world.defaultReplyAssistPresetId??null,
    model:world.defaultApiModelConfigId??'',
  };
}
