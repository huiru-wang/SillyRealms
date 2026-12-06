import type {Presentation} from '@sillyrealms/sdk/presentation';
import type {StateSchema} from '@sillyrealms/sdk/state-validation';
export type {StateDefinition} from '@sillyrealms/sdk/state-validation';
export type Tag={name:string;worldCount:number};
export type WorldPublication={
 package_id:string;authors:Array<{name:string;url?:string}>;creator_notes?:string;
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
export type WorldListItem=WorldVersionSummary & {id:string;name:string;publication:WorldPublication;cover:string|null;coverMosaicEnabled:boolean;tags:string[];sessionCount:number;createdAt:number;updatedAt:number};
type ContentLoad = {
 mode?: 'always' | 'on_mention' | 'never';
 keywords?: string[];
 keyword_logic?: 'any' | 'all';
 exclude_keywords?: string[];
 when?: string;
};
export type Character={id:string;name:string;presentation?:Presentation;prompt?:string;avatar?:string;user_selectable?:boolean;order?:number;load?:ContentLoad};
export type Opening={user_character_ids?:string[];presentation?:Presentation;id:string;name:string;content:string;state?:Array<{id:string;value:unknown}>};
export type LoreEntry={id:string;title?:string;prompt:string;enabled?:boolean;load?:ContentLoad & {order?:number}};
export type WorldDetail=WorldVersionSummary & {id:string;revision:number;specVersion:string;publication:WorldPublication;name:string;cover:string|null;coverMosaicEnabled:boolean;tags:string[];
 presentation:Presentation|null;characters:Character[];openings:Opening[];
 resources:({id:string;asset:string;prompt:string} & ({type:'background'|'music'|'sound'}|{type:'sprite';characterId:string}))[]|null;
 lorebook:{entries:LoreEntry[]}|null;stateDefinition:StateSchema|null;
 components:Array<{id:string;path?:string;component?:string}>|null;stageComponent:string|null;stageExtensions?:import('@sillyrealms/sdk/stage-ui').StageExtension[]|null;messageRender:unknown;extensions:unknown;
 defaultPresetId:string|null;defaultReplyAssistPresetId:string|null;defaultApiModelConfigId:string|null;createdAt:number;updatedAt:number};
export type WorldPatch=Partial<Pick<WorldDetail,'name'|'tags'|'defaultPresetId'|'defaultReplyAssistPresetId'|'defaultApiModelConfigId'|'coverMosaicEnabled'>>;
export type Session={id:string;worldId:string;title:string|null;updatedAt:number;cover:string|null};
