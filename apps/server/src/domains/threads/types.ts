import type { EntryKind } from './entry.js';
import type { MaterialRef } from '../../shared/transcript.js';
export type { NarrativeStopReason } from '../../shared/turn-outcome.js';
export type LoadedMaterial = MaterialRef & { text: string };
export type ThreadRef = { sessionId: string; threadId: string };
export type CompactionEntry = Extract<SessionEntry, { type: 'compaction' }>;
export type SessionEntry = ThreadRef & {
  id: string;
  parentId: string | null;
  runId: string;
  seq: number;
  timestamp: number;
  createdAt: number;
  updatedAt: number;
} & EntryKind;
