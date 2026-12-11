import type { NarrativeExecutor } from '../agent/index.js';
import type { RuntimeCache, RunWritePermit } from '../../infrastructure/cache/index.js';
import type { RunLogger, RunLogSink } from '../../infrastructure/logging/run-logger.js';
import type { TransactionRunner } from '../../infrastructure/database/transaction.js';
import type { CredentialService } from '../credentials/index.js';
import type { SessionService } from '../sessions/index.js';
import type { SettingsReader } from '../settings/index.js';
import type { PluginService } from '../plugins/index.js';
import type { ModelService } from '../models/index.js';
import type { StateService, StateEvent } from '../state/index.js';
import type { EventHub } from '../../infrastructure/events/event-hub.js';
import type { ModelClient } from '../../infrastructure/model/client.js';
import type { SavedUserMessage, MessageDeletedEvent } from './events.js';
import type { ContextDependencies, PreparedContext, SummaryModelRequest } from '../context/index.js';

export type SubmitInput = {
  sessionId: string;
  input: { text: string };
  expectedTipEntryId: string | null;
};

export type AcceptedNarrative = {
  runId: string;
  userEntryId: string;
  /** Reserved at acceptance; terminal events identify whether this entry was actually saved. */
  assistantEntryId: string;
  userMessage: SavedUserMessage;
  tipEntryId: string | null;
  deletedMessageIds: string[];
};

export type NarrativeDependencies = {
  agentForSession?: (sessionId: string) => NarrativeExecutor | undefined;
  plugins?: Pick<PluginService, 'reset' | 'clearOldLogs'>;
  settings: Pick<SettingsReader, 'getOptional'>;
  cache: RuntimeCache;
  sessions: ContextDependencies['sessions'] & Pick<SessionService,
    'beginRun' | 'restartRun' | 'setContextConfig' | 'settleRun' | 'markStopping' |
    'getRun' | 'listRuns' | 'recordedUsage' | 'latestGenerationRunId'>;
  worlds: ContextDependencies['worlds'];
  presets: ContextDependencies['presets'];
  models: Pick<ModelService, 'get' | 'require'>;
  state: ContextDependencies['state'] & Pick<StateService, 'describeChange' | 'getCurrentRun'>;
  credentials: Pick<CredentialService, 'get'>;
  modelClient: Pick<ModelClient, 'resolve' | 'assertMessageOrder' | 'stream'>;
  events: EventHub;
  transaction: TransactionRunner;
  /** Defaults to one formatted console line per observation; injectable for embedding/tests. */
  logSink?: RunLogSink;
  onStorageFailure?: (error: unknown) => void;
};

export type NarrativeExecution = {
  executeBody: NarrativeExecutor;
  writePermit: RunWritePermit;
  sessionId: string;
  runId: string;
  userEntryId: string;
  assistantEntryId: string;
  userMessage: SavedUserMessage;
  tipEntryId: string | null;
  deletedMessageIds: string[];
  provider: string | null;
  model: string | null;
  prepared: Promise<PreparedContext>;
  getApiKey: (credentialRef: SummaryModelRequest['credentialRef']) => Promise<string>;
  signal: AbortSignal;
  log: RunLogger;
};

export type ReadyNarrative = Pick<AcceptedNarrative, 'userMessage' | 'tipEntryId' | 'deletedMessageIds'> & {
  notifications: Array<MessageDeletedEvent | StateEvent>;
};
export type ActiveNarrative = {
  bodyExecutor: 'model' | 'pi-agent'; executeBody: NarrativeExecutor;
  runId: string; assistantEntryId: string; controller: AbortController; completion: Promise<void>; log: RunLogger;
};
