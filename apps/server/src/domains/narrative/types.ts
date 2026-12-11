import type { NarrativeExecutor } from './agent/execute.js';
import type { RuntimeCache, RunWritePermit } from '../../infrastructure/cache/index.js';
import type { RunLogger, RunLogSink } from '../../infrastructure/logging/run-logger.js';
import type { TransactionRunner } from '../../infrastructure/database/transaction.js';
import type { CredentialService } from '../credentials/index.js';
import type { SessionService } from '../sessions/index.js';
import type { SettingsReader } from '../settings/index.js';
import type { ModelService } from '../models/index.js';
import type { EventHub } from '../../infrastructure/events/event-hub.js';
import type { ModelClient } from '../../infrastructure/model/client.js';
import type { SavedUserMessage } from './events.js';
import type { ContextDependencies, PreparedContext, SummaryModelRequest } from '../context/index.js';

export type SubmitInput = {
  sessionId: string;
  input: { text: string };
  expectedTipEntryId: string | null;
};

export type AcceptedNarrative = {
  runId: string;
  userEntryId: string;
  userMessage: SavedUserMessage;
  tipEntryId: string | null;
};

export type NarrativeDependencies = {
  executeAgent: NarrativeExecutor;
  settings: Pick<SettingsReader, 'getOptional'>;
  cache: RuntimeCache;
  sessions: ContextDependencies['sessions'] & Pick<SessionService,
    'beginRun' | 'appendAssistant' | 'updateAssistant' | 'appendMaterials' | 'setContextConfig' | 'settleRun' | 'markStopping' |
    'getRun' | 'listRuns' | 'recordedUsage'>;
  worlds: ContextDependencies['worlds'];
  presets: ContextDependencies['presets'];
  models: Pick<ModelService, 'get' | 'require'>;
  state: ContextDependencies['state'];
  credentials: Pick<CredentialService, 'get'>;
  modelClient: Pick<ModelClient, 'resolve' | 'assertMessageOrder' | 'stream'>;
  events: EventHub;
  transaction: TransactionRunner;
  /** Defaults to one formatted console line per observation; injectable for embedding/tests. */
  logSink?: RunLogSink;
  onStorageFailure?: (error: unknown) => void;
};

export type NarrativeExecution = {
  writePermit: RunWritePermit;
  sessionId: string;
  runId: string;
  userMessage: SavedUserMessage;
  tipEntryId: string | null;
  provider: string | null;
  model: string | null;
  prepared: Promise<PreparedContext>;
  getApiKey: (credentialRef: SummaryModelRequest['credentialRef']) => Promise<string>;
  signal: AbortSignal;
  log: RunLogger;
};

export type ReadyNarrative = Pick<AcceptedNarrative, 'userMessage' | 'tipEntryId'>;
export type ActiveNarrative = {
  runId: string; controller: AbortController; completion: Promise<void>; log: RunLogger;
};
