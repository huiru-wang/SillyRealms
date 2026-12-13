export type {TtsInput,TtsControls,TtsResult,TtsDescription,TtsEventData,TtsStages} from '../tts-contract.js';
export { useSRAssets, type AssetWriter } from './asset-write.js';
export { useSRAssetUrl } from '../asset-context.js';
import { ComposerButton } from './composer-button';
import { WorldStory } from './world-story';
import { ErrorNotification } from '../error-notification.js';
import { MessageContent } from '../message-content.js';
import { WorldDocumentRenderer } from './document.js';
export {
  useSRLocale,
  useSRWorld,
  useSRSession,
  useSRCapabilities,
  useSRState,
  useSRStateAPI,
} from './context.js';
export type { MessageComponentProps } from '../story-types.js';
export { useSRUIState } from './ui-state';
export type {
  Accepted,
  Field,
  Message,
  PluginRunRecord,
  PluginView,
  ReadOptions,
  ReadStatus,
  Run,
  RunPage,
  RunQuery,
  RunUsage,
  Scope,
  SessionEventData,
  SessionStatus,
  SessionView,
  SetDraftResult,
  StageEvent,
  StopReason,
  Target,
  Value,
  WorldView,
  Write,
  WriteResult,
} from '../stage-contract.js';
export const SR = Object.freeze({ ComposerButton, WorldStory, ErrorNotification, MessageBody: MessageContent, Document: WorldDocumentRenderer });

/** The component loader binds this export to the importing plugin package. */
export function useSRPlugin(): import('../stage-contract.js').PluginView {
  throw Error('PLUGIN_UNAVAILABLE');
}

export type {ModelConnection, ModelConnectionPage, ModelTask} from './capabilities';

export type { AgentRequest, AgentControls, AgentCaller, TextResult } from '../agent-contract.ts';

export {useSRCommand} from './commands';
export type {SessionCommand, CommandCall, CommandText} from './commands';
