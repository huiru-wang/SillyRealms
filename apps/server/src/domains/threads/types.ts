import type { EntryKind } from './entry.js';
import type { MaterialRef } from '../../shared/transcript.js';
export type { NarrativeStopReason } from '../../shared/turn-outcome.js';
export type LoadedMaterial = MaterialRef & { text: string };
export type SessionEntry = {
  id: string;
  threadId: string | null;
  parentId: string | null;
  runId: string;
  seq: number;
  timestamp: number;
  createdAt: number;
  updatedAt: number;
} & EntryKind;
