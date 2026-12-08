import type {Value} from '../../../../../packages/sr-sdk/src/stage-contract';

export type SessionRuntimeConfig={
  tts?: {modelConfigId:string;providerId:string;modelId:string;voiceId?:string;extensions?:Record<string,Value>}|null;
  narrativePresetId:string;apiModelConfigId:string|null;replyAssistPresetId:string|null;replyAssistGoal:string;fontSize:number;
};
export type SessionSummary={id:string;worldId:string;runtimeConfig:SessionRuntimeConfig;worldName:string;cover:string|null;title:string|null;updatedAt:number};
export type Session=SessionSummary & {userCharacterId:string;tipEntryId:string|null};
