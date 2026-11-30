import type { ContextReference } from '@sillyrealms/sdk/context-reference';
import type { NarrativeHistoryMessage } from '../stages/history/index.js';

export type CandidateMessages = { history: readonly NarrativeHistoryMessage[]; summary: string };
type NativeSelection = CandidateMessages & { type: 'messages' };
type TextSelection = { type: 'text'; value: string; summaryBytes: number };
const publicMessage = (item: NarrativeHistoryMessage) => ({ role: item.role, content: item.text });

function readRecent(history: CandidateMessages['history'], index: number, { role, field }: ContextReference): TextSelection {
  // A template subscript counts back from the newest ordinary message, even when a summary leads the collection.
  for (let i = history.length - 1; i >= 0; i--) {
    const message = history[i]!;
    if (role && role !== message.role) continue;
    if (index-- === 0) {
      const record = publicMessage(message);
      return { type: 'text', value: field ? record[field] : JSON.stringify(record, null, 4), summaryBytes: 0 };
    }
  }
  return { type: 'text', value: '', summaryBytes: 0 };
}

export function createContextReader(source: CandidateMessages) {
  const collections = new Map<ContextReference['role'], NativeSelection>();
  const serialized = new Map<ContextReference['role'], TextSelection>();
  return (ref: ContextReference, native: boolean): NativeSelection | TextSelection => {
    const { role, recentIndex } = ref;
    if (recentIndex !== undefined) return readRecent(source.history, recentIndex, ref);
    let collection = collections.get(role);
    if (!collection) {
      collection = { type: 'messages', summary: role ? '' : source.summary,
        history: role ? source.history.filter(item => item.role === role) : source.history };
      collections.set(role, collection);
    }
    if (native) return collection;
    const cached = serialized.get(role);
    if (cached) return cached;
    const records: { role: string; content: string }[] = collection.history.map(publicMessage);
    const { summary } = collection;
    if (summary) records.unshift({ role: 'compaction', content: summary });
    const result: TextSelection = { type: 'text', value: JSON.stringify(records, null, 4),
      summaryBytes: summary ? Buffer.byteLength(JSON.stringify(summary)) - 2 : 0 };
    serialized.set(role, result);
    return result;
  };
}
