import { stageSlots, type WorldUI } from '@sillyrealms/sdk/stage-ui';
import { WORLD_CARD_VERSION } from '@sillyrealms/sdk/world-card-version';
import { api, ApiError } from '../../../api.ts';
import type { HttpRequest } from '../../../transport/http.ts';
import type { ResourceGroup } from '@sillyrealms/sdk/world-resources';
import type {Presentation} from '@sillyrealms/sdk/presentation';
import type {StateSchema} from '@sillyrealms/sdk/state-validation';
export type {StateDefinition} from '@sillyrealms/sdk/state-validation';
export type Tag={name:string;worldCount:number};
export type WorldPublication={
 authors:Array<{name:string;url?:string}>;creator_notes?:string;
 release:{version:string;published_at:string;notes:string};homepage?:string;update_url?:string;
};
export type WorldVersionSummary={
 currentVersion:string;latestVersion:string|null;
 updateStatus:'no_source'|'not_checked'|'checking'|'ready'|'failed';
};
export type WorldRelease={
 version:string;title?:string;published_at:string;notes:string;spec_version:string;supported:boolean;
 artifact:{format:'zip'|'json';url:string;sha256:string;size_bytes:number};
};
export type WorldVersionsView=WorldVersionSummary & {
 worldId:string;lastSuccessAt:number|null;lastAttemptAt:number|null;errorCode:string|null;versions:WorldRelease[];
};
export type WorldVersionApplication={version:string;expectedSha256:string;expectedRevision:number};
export type WorldListItem=WorldVersionSummary & {id:string;contentKey:string;name:string;publication:WorldPublication;cover:string|null;coverMosaicEnabled:boolean;tags:string[];sessionCount:number;createdAt:number;updatedAt:number};
type ContentLoad = {
 mode?: 'always' | 'on_mention' | 'on_demand' | 'never';
 order?: number;
 description?: string;
 keywords?: string[];
 keyword_logic?: 'any' | 'all';
 exclude_keywords?: string[];
};
export type Character={id:string;name:string;presentation?:Presentation;prompt?:string;avatar?:string;user_selectable?:boolean;load?:ContentLoad};
export type Opening={user_character_ids?:string[];presentation?:Presentation;id:string;name:string;content:string;state?:Array<{id:string;value:unknown}>};
export type LoreEntry={id:string;title?:string;prompt:string;enabled?:boolean;load?:ContentLoad};
export type WorldDetail=WorldVersionSummary & {id:string;contentKey:string;revision:number;specVersion:string;publication:WorldPublication;name:string;cover:string|null;coverMosaicEnabled:boolean;tags:string[];
 presentation:Presentation|null;characters:Character[];openings:Opening[];
 resources:ResourceGroup[]|null;
 lorebook:{entries:LoreEntry[]}|null;stateDefinition:StateSchema|null;
 ui:WorldUI|null;extensions:unknown;
 defaultPresetId:string|null;createdAt:number;updatedAt:number};
export type WorldPatch=Partial<Pick<WorldDetail,'name'|'tags'|'defaultPresetId'|'coverMosaicEnabled'>>;
export type Session={id:string;worldId:string;title:string|null;updatedAt:number;cover:string|null};

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function only(value: Record<string, unknown>, keys: readonly string[]) {
  return Object.keys(value).every(key => keys.includes(key));
}
function text(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}
function entries(value: unknown, valid: (entry: Record<string, unknown>) => boolean) {
  return Array.isArray(value) && value.every(item => object(item) && text(item.id) && valid(item));
}
function rule(value: Record<string, unknown>) {
  const replacement = value.replacement;
  if (!only(value, ['id','name','roles','pattern','flags','replacement']) ||
      !text(value.pattern) || !Array.isArray(value.roles) || !value.roles.length ||
      !value.roles.every(role => role === 'user' || role === 'assistant') ||
      ('name' in value && typeof value.name !== 'string') ||
      ('flags' in value && typeof value.flags !== 'string') || !object(replacement)) return false;
  return replacement.type === 'component'
    ? only(replacement, ['type','component']) && text(replacement.component)
    : (replacement.type === 'html' || replacement.type === 'markdown') &&
      only(replacement, ['type','text']) && typeof replacement.text === 'string';
}

/** Both response projections require an explicit UI declaration, including null. */
export function hasWorldUI(world: unknown): world is {ui: WorldUI | null} {
  if (!object(world) || !Object.hasOwn(world, 'ui') ||
      ['components','stageComponent','stageExtensions','messageRender','stage_main','stage_slots',
       'message_rules','stage_component','stage_extensions','message_render'].some(key => Object.hasOwn(world,key))) return false;
  const ui = world.ui;
  return ui === null || (object(ui) && only(ui, ['components','stage_main','stage_slots','message_rules']) &&
    (!('stage_main' in ui) || text(ui.stage_main)) &&
    (!('components' in ui) || entries(ui.components, item => only(item, ['id','path']) && text(item.path))) &&
    (!('stage_slots' in ui) || entries(ui.stage_slots, item => only(item, ['id','slot','component']) &&
      stageSlots.some(slot => slot === item.slot) && text(item.component))) &&
    (!('message_rules' in ui) || entries(ui.message_rules, rule)));
}

export async function requestWorldDetail(path: string, options?: RequestInit, request: HttpRequest = api) {
  const result = await request<{item:WorldDetail}>(path, options);
  const item = result?.item;
  if (!item || !text(item.id) || !text(item.contentKey) || item.specVersion !== WORLD_CARD_VERSION || !hasWorldUI(item))
    throw new ApiError('INVALID_RESPONSE', 'Invalid world detail');
  return result;
}
