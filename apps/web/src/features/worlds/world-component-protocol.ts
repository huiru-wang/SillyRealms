import {statePathParts} from '@sillyrealms/sdk/state-validation';
export function previewPaths(method:unknown,input:unknown):string[]{
  if(method!=='world.queryGlobal'||!input||typeof input!=='object'||Object.keys(input).length!==1||!('paths' in input))throw Error('API_NOT_ALLOWED');
  const paths=input.paths;
  if(!Array.isArray(paths)||paths.length>100||paths.some(path=>typeof path!=='string'||path.length>2048||!statePathParts(path)))throw Error('INVALID_STATE_PATH');
  return paths;
}
