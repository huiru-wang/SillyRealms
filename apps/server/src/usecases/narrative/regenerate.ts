import type { RunWritePermit } from '../../infrastructure/cache/index.js';
import type { NarrativeDependencies, ReadyNarrative } from './types.js';

/** Capture the effective state change in the same transaction as the replacement. */
export function prepareRegeneration(deps: NarrativeDependencies,
  permit: RunWritePermit, assistantEntryId: string): ReadyNarrative {
  return deps.transaction(() => {
    const { sessionId, runId } = permit;
    const before = deps.state.getCurrentMessage(sessionId);
    const ready = deps.sessions.restartRun(assistantEntryId, permit);
    const notifications: ReadyNarrative['notifications'] = ready.deletedMessageIds.map(messageId => ({
      event: 'message.deleted', data: { sessionId, runId, assistantEntryId, messageId, tipEntryId: ready.tipEntryId },
    }));
    const change = deps.state.describeChange('message', before, deps.state.getCurrentMessage(sessionId));
    if (change) notifications.push(change);
    return { ...ready, notifications };
  });
}
