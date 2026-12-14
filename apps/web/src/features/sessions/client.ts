import { WORLD_CARD_VERSION } from '@sillyrealms/sdk/world-card-version';
import type { StageManifest } from '../worlds/stage-world';
import {api,json} from '../../api.ts';
import type {Session} from './types.ts';
export type SessionPatch={expectedModelConfigId?:string;onlyIfModelUnset?:true;title?:string|null;runtimeConfig?:Partial<Session['runtimeConfig']>};
export async function readSession(id:string,signal?:AbortSignal):Promise<Session>{
  return (await api<{item:Session}>('v1/sessions/'+encodeURIComponent(id),{signal,cache:'no-store'})).item;
}
export async function updateSession(id:string,patch:SessionPatch,signal?:AbortSignal):Promise<Session>{
  return (await api<{item:Session}>('v1/sessions/'+encodeURIComponent(id),{method:'PATCH',body:json(patch),signal})).item;
}
export type RuntimeConfig={stage:{origin:string;entryPath:'/frame.html'};debug:boolean};
export function deleteSession(id:string){
  return api<{id:string}>('v1/sessions/'+encodeURIComponent(id),{method:'DELETE'});
}
export async function readStage(id: string, signal: AbortSignal) {
  const result = await api<{session: Session; world: StageManifest; deployment: RuntimeConfig}>(
    'v1/sessions/' + encodeURIComponent(id) + '/stage', {signal, cache: 'no-store'});
  if (result?.session?.id !== id || !result.session.runtimeConfig || result.world?.id !== result.session.worldId ||
      result.world?.specVersion!==WORLD_CARD_VERSION || !result.world.contentKey || !('stageComponent' in result.world) ||
      !('stageExtensions' in result.world) || !('messageRender' in result.world) ||
      !result.deployment?.stage?.origin || result.deployment.stage.entryPath!=='/frame.html' || typeof result.deployment.debug!=='boolean') throw Error('INVALID_RESPONSE');
  return result;
}
