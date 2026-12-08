export const worldNpmAsset = 'assets/sr-stage-npm.cjs';
export const defaultStage = '$WorldStory';

export function isStageImport(name: string) {
  return !name.startsWith('sillyrealms/stage-components/') && /^[a-z0-9][\w-]*\/[a-z0-9][\w-]*\/[A-Za-z][\w]*$/.test(name);
}
