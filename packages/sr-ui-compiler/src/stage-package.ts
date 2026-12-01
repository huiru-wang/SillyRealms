export const stagePackage = 'sillyrealms/stage-components';
export const stageExports = ['Stage', 'ReadingPane', 'WorldStory', 'ActionSuggestions', 'CharacterSprites', 'VisualNovel'] as const;
export const defaultStage = stagePackage + '/Stage';
const imports = new Set(stageExports.map(name => stagePackage + '/' + name));

export function isStageImport(name: string) {
  return imports.has(name);
}
