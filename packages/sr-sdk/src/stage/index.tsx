import { ComposerButton } from './composer-button';
import { WorldStory } from './world-story';
import { ErrorNotification } from '../error-notification.js';
import { MessageContent } from '../message-content.js';
import { WorldDocumentRenderer } from './document.js';
export {
  useSRWorld,
  useSRSession,
  useSRCapabilities,
  useSRState,
  useSRStateAPI,
} from './context.js';
export type { MessageComponentProps } from '../story-types.js';
export { useSRUIState } from './ui-state';
export type {
  AssetSource,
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
  ToolCall,
  Value,
  WorldView,
  Write,
  WriteResult,
} from '../stage-contract.js';
export const SR = Object.freeze({ ComposerButton, WorldStory, ErrorNotification, MessageBody: MessageContent, Document: WorldDocumentRenderer });

/** The session stage binds this export to the importing plugin package. */
export function useSRPlugin(): import('../stage-contract.js').PluginView {
  throw Error('PLUGIN_UNAVAILABLE');
}

/** The isolated plugin setting entry supplies this binding. Stage and preview have no settings port. */
export function usePluginKV<T>(_key:string,_defaultValue:T):[T,(value:T)=>void] {
  throw Error('usePluginKV 需要插件详情页环境');
}

export type {SpeechInput, SpeechOption, SpeechResult} from './speech';
