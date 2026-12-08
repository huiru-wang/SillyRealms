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

/** The component loader binds this export to the importing plugin package. */
export function useSRPlugin(): import('../stage-contract.js').PluginView {
  throw Error('PLUGIN_UNAVAILABLE');
}

export type {SpeechInput, SpeechOption, SpeechResult} from './speech';
export type {ModelConnection, ModelConnectionPage, ModelTask, SpeechSpecification} from './capabilities';
