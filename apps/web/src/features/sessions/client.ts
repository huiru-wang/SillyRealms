import { WORLD_CARD_VERSION } from '@sillyrealms/sdk/world-card-version';
import {hasWorldUI} from '../worlds/api/worlds.ts';
import type { StageManifest } from '../worlds/stage-world';
import {api,json} from '../../api.ts';
import type {StageSessionConfig} from '@sillyrealms/sdk';
import {isStageSessionConfig} from './runtime-config.ts';
import type {Session} from './types.ts';
export type SessionPatch={expectedAgentId?:string;expectedModelConfigId?:string;onlyIfModelUnset?:true;title?:string|null;runtimeConfig?:Partial<Session['runtimeConfig']>};
export async function updateSession(id:string,patch:SessionPatch,signal?:AbortSignal):Promise<Session>{
  return (await api<{item:Session}>('v1/sessions/'+encodeURIComponent(id),{method:'PATCH',body:json(patch),signal})).item;
}
export type Deployment={stage:{origin:string;entryPath:'/frame.html'};debug:boolean};
export function deleteSession(id:string){
  return api<{id:string}>('v1/sessions/'+encodeURIComponent(id),{method:'DELETE'});
}

export type SessionDetail = Session & {runtimeConfig: StageSessionConfig};
type StageDetail = {world: StageManifest; deployment: Deployment};

export function readSession(id: string, signal?: AbortSignal): Promise<{item: SessionDetail}>;
export function readSession(id: string, signal: AbortSignal, include: 'stage'): Promise<{item: SessionDetail; stage: StageDetail}>;
export async function readSession(id: string, signal?: AbortSignal, include?: 'stage') {
  const result = await api<{item: SessionDetail; stage?: StageDetail}>(
    'v1/sessions/' + encodeURIComponent(id) + (include ? '?include=stage' : ''), {signal, cache:'no-store'});
  if (result?.item?.id !== id || !isStageSessionConfig(result.item.runtimeConfig)) throw Error('INVALID_RESPONSE');
  if (include === 'stage') {
    const {world, deployment} = result.stage ?? {};
    if (!world || world.id !== result.item.worldId || world.specVersion !== WORLD_CARD_VERSION ||
        !world.contentKey || !hasWorldUI(world) ||
        !deployment?.stage?.origin || deployment.stage.entryPath !== '/frame.html' || typeof deployment.debug !== 'boolean') {
      throw Error('INVALID_RESPONSE');
    }
  }
  return result;
}
