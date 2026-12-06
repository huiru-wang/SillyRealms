export const worldNpmAsset = 'assets/sr-stage-npm.cjs';
export const stagePackage = 'sillyrealms/stage-components';
export const stageExports = ['Stage', 'ReadingPane', 'WorldStory'] as const;
// Retired default imports resolve to empty slots for already installed worlds.
const retiredImports = new Set(['CharacterSprites', 'ActionSuggestions'].map(name => stagePackage + '/' + name));
export function isRetiredStageImport(name: string) { return retiredImports.has(name); }
export const defaultStage = stagePackage + '/Stage';
const imports = new Set(stageExports.map(name => stagePackage + '/' + name));

export function isStageImport(name: string) {
  if (name.startsWith(stagePackage + '/')) return imports.has(name);
  return /^[a-z0-9][\w-]*\/[a-z0-9][\w-]*\/[A-Za-z][\w]*$/.test(name);
}
