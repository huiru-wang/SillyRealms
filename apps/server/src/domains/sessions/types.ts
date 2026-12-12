import type { z } from 'zod';
import type { JsonObject } from '../../infrastructure/database/connection.js';
import type {
  createSessionSchema, metricsSchema, runtimeConfigSchema, sessionGroupPageSchema, sessionListSchema, updateSessionSchema,
} from './schema.js';

export type RequestMetrics = z.infer<typeof metricsSchema>;
export type SessionRuntimeConfig = z.infer<typeof runtimeConfigSchema>;
export type Session = {
  id: string; worldId: string; runtimeConfig: SessionRuntimeConfig;
  userCharacterId: string; tipEntryId: string | null; title: string | null;
  state: JsonObject; createdAt: number; updatedAt: number;
};
export type LoadedMaterial = { role: 'lorebook' | 'character'; materialId: string; text: string };
export type EntryKind = { type: 'message'; role: 'user' | 'assistant' }
  | { type: 'model_message'; role: 'assistant' | 'toolResult' }
  | { type: 'compaction'; role: null }
  | { type: 'material'; role: LoadedMaterial['role']; materialId: string };
export type SessionEntry = {
  id: string; sessionId: string; parentId: string | null; runId: string; seq: number;
  timestamp: number; payload: JsonObject; extData: JsonObject;
  status: 'complete' | 'partial' | 'streaming' | null; createdAt: number; updatedAt: number;
} & EntryKind;

export type SessionGroupOptions = z.infer<typeof sessionGroupPageSchema>;
export type WorldSessionGroup = {
  worldId: string;
  lastSessionUpdatedAt: number;
  sessionCount: number;
  sessions: Pick<Session, 'id' | 'title' | 'updatedAt'>[];
};

export type SessionPage = { items: Session[]; hasMore: boolean };

export type CreateSessionInput = z.input<typeof createSessionSchema>;
export type UpdateSessionInput = z.infer<typeof updateSessionSchema>;
export type SessionListOptions = z.input<typeof sessionListSchema>;

export type { NarrativeStopReason } from '../../shared/turn-outcome.js';
