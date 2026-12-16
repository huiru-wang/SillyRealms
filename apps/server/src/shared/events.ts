import type { ToolView } from '@sillyrealms/sdk/tool-contract';
import type { Json, StateScope } from '@sillyrealms/sdk/state-validation';
import type { NarrativeStopReason } from './turn-outcome.js';

type RunEventFields = {
  sessionId: string;
  runId: string;
  timestamp: number;
  provider: string | null;
  model: string | null;
};

type CompletedMessage<Role extends 'user' | 'assistant'> = {
  id: string;
  role: Role;
  status: 'complete';
  content: string;
  timestamp: number;
};

type SettledRun = RunEventFields & {
  savedMessageIds: readonly string[];
  tipEntryId: string | null;
};

export type AppEventData = {
  'plugins.catalog.updated': Record<string, never>;
  'world.updated': {
    sessionId: string;
    worldId: string;
    version: string;
    revision: number;
    timestamp: number;
  };
  'run.state_update.requested': { sessionId: string; runId: string; tipEntryId: string };
  'state.changed': { runId?: string; scope: StateScope; path: string; value: Json };
  'session.created': {
    sessionId: string;
    tipEntryId: string;
    timestamp: number;
    opening: { runId: string; message: CompletedMessage<'assistant'> };
  };
  'session.configuration.updated': { sessionId: string };
  'session.context_activation.updated': { sessionId: string; runId: string };
  'run.created': RunEventFields & {
    messages: readonly [CompletedMessage<'user'>];
    tipEntryId: string | null;
  };
  'run.summarizing': RunEventFields;
  'run.summarized': RunEventFields & { entryId: string };
  'run.tool': RunEventFields & { tool: ToolView };
  'run.delta': RunEventFields & {
    messageId: string;
    offset: number;
    reasoningOffset?: number;
    status: 'streaming' | 'complete' | 'partial';
    messages: readonly [{
      role: 'assistant';
      delta: { content: string; reasoning_content?: string };
      snapshot?: { content: string; reasoning_content?: string };
    }];
  };
  'run.usage': RunEventFields & {
    usage: {
      knownUsage: {
        inputTokens: number;
        outputTokens: number;
        totalTokens: number;
        cacheReadTokens: number;
        cacheWriteTokens: number;
      };
      recordedRequestCount: number;
      unknownUsageRequestCount: number;
    };
  };
  'run.completed': SettledRun;
  'run.stopped': SettledRun & { stop_reason: NarrativeStopReason };
};

export type AppEventName = keyof AppEventData;

export type AppEvent = {
  [Name in AppEventName]: { event: Name; data: AppEventData[Name] }
}[AppEventName];
