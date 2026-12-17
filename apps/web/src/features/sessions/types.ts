import type {StageSessionConfig} from '@sillyrealms/sdk';
export type SessionRuntimeConfig = {
  -readonly [K in keyof StageSessionConfig]: StageSessionConfig[K];
};
export type SessionSummary={id:string;worldId:string;runtimeConfig:SessionRuntimeConfig;worldName:string;cover:string|null;title:string|null;updatedAt:number};
export type Session=SessionSummary & {busy:boolean;userCharacterId:string;tipEntryId:string|null};
