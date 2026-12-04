export const stagePackage = 'sillyrealms/stage-components';
export const stageExports = ['Stage', 'ReadingPane', 'WorldStory', 'ActionSuggestions', 'VisualNovel'] as const;
// Installed worlds can still import this retired slot. It has no implementation or catalogue entry.
export const retiredSpriteImport = stagePackage + '/CharacterSprites';
export const defaultStage = stagePackage + '/Stage';
const imports = new Set(stageExports.map(name => stagePackage + '/' + name));

export function isStageImport(name: string) {
  return imports.has(name);
}
