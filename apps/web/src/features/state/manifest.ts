import type {Scope as StateScope} from '../../../../../packages/sr-sdk/src/stage-contract.js';
import {isSafeStateKey} from '@sillyrealms/sdk/state-validation';

export type StateManifest={scopes:Partial<Record<StateScope,Record<string,true>>>};
/** The stage receives declared root names, without author rules or private initial values. */
export function stateManifest(state:unknown):StateManifest {
  const result:StateManifest={scopes:{}};
  if(!state || typeof state !== 'object') return result;
  for(const scope of ['global','session','message'] as const){
    const definitions=(state as Record<string,unknown>)[scope];
    if(Array.isArray(definitions)) result.scopes[scope]=Object.fromEntries(definitions
      .filter(field=>field && typeof field.id === 'string' && isSafeStateKey(field.id)).map(field=>[field.id,true]));
  }
  return result;
}
