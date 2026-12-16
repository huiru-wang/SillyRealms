import type { EntryKind } from './entry.js';
import type { MaterialRef } from '../../shared/transcript.js';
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
export type LoadedMaterial = MaterialRef & { text: string };
export type SessionEntry = {
  id: string; sessionId: string; parentId: string | null; runId: string; seq: number;
  timestamp: number; createdAt: number; updatedAt: number;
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
