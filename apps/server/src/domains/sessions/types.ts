import type { z } from 'zod';
import type { JsonObject } from '../../infrastructure/database/connection.js';
import type {
  createSessionSchema, runtimeConfigSchema, sessionGroupPageSchema, sessionListSchema, updateSessionSchema,
} from './schema.js';

export type SessionRuntimeConfig = z.infer<typeof runtimeConfigSchema>;
export type Session = {
  id: string; worldId: string; runtimeConfig: SessionRuntimeConfig;
  userCharacterId: string; tipEntryId: string | null; title: string | null;
  state: JsonObject; createdAt: number; updatedAt: number;
};
import type {LoadedMaterial} from '../threads/index.js';
export type {LoadedMaterial};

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
