import type { NarrativeStopReason } from '../../shared/turn-outcome.js';
import type { RunUsage } from '../sessions/index.js';

export type RunEventFields = {
  runId: string; sessionId: string; provider: string | null; model: string | null; timestamp: number;
};
export type SavedUserMessage = { id: string; role: 'user'; status: 'complete'; content: string; timestamp: number };
type SavedRun = RunEventFields & { savedMessageIds: string[]; tipEntryId: string | null };
export type NarrativeEvent =
  | { event: 'run.created'; data: RunEventFields & { messages: [SavedUserMessage]; tipEntryId: string | null } }
  | { event: 'run.summarizing'; data: RunEventFields }
  | { event: 'run.summarized'; data: RunEventFields & { entryId: string } }
  | { event: 'run.tool'; data: RunEventFields & { active: boolean } }
  | { event: 'run.delta'; data: RunEventFields & { messageId: string; offset: number;
      status: 'streaming' | 'complete' | 'partial'; messages: [{ role: 'assistant'; delta: { content: string }; snapshot?: { content: string } }] } }
  | { event: 'run.usage'; data: RunEventFields & { usage: RunUsage } }
  | { event: 'run.completed'; data: SavedRun }
  | { event: 'run.stopped'; data: SavedRun & { stop_reason: NarrativeStopReason } };
export type NarrativeTerminalEvent = Extract<NarrativeEvent, { event: 'run.completed' | 'run.stopped' }>;
export type NarrativeSettlement = {
  notifications: Array<{ event: 'session.context_activation.updated'; data: { sessionId: string; runId: string } }>;
  usage: Extract<NarrativeEvent, { event: 'run.usage' }>;
  terminal: NarrativeTerminalEvent;
};
