import type { SessionCapabilities } from '../../../../../packages/sr-sdk/src/stage-contract';

export type SessionRuntimeConfig={
  actionSuggestions:boolean;
  narrativePresetId:string;apiModelConfigId:string|null;replyAssistPresetId:string|null;replyAssistGoal:string;fontSize:number;
};
export type SessionSummary={id:string;worldId:string;runtimeConfig:SessionRuntimeConfig;worldName:string;cover:string|null;title:string|null;updatedAt:number};
export type Session=SessionSummary & {capabilities:SessionCapabilities;userCharacterId:string;tipEntryId:string|null};
