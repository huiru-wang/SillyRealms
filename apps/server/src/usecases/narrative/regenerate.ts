import type { RunWritePermit } from '../../infrastructure/cache/index.js';
import type { NarrativeDependencies, ReadyNarrative } from './types.js';

/** Capture the effective state change in the same transaction as the replacement. */
export function prepareRegeneration(deps: NarrativeDependencies,
  permit: RunWritePermit, assistantEntryId: string): ReadyNarrative {
  const result = deps.transaction(() => {
    const { sessionId, runId } = permit;
    const before = deps.state.getCurrentRun(sessionId);
    deps.plugins?.reset(sessionId, runId);
    const ready = deps.sessions.restartRun(assistantEntryId, permit);
    const notifications: ReadyNarrative['notifications'] = ready.deletedMessageIds.map(messageId => ({
      event: 'message.deleted', data: { sessionId, runId, assistantEntryId, messageId, tipEntryId: ready.tipEntryId },
    }));
    const change = deps.state.describeChange('run', before, deps.state.getCurrentRun(sessionId));
    if (change) notifications.push(change);
    return { ...ready, notifications };
  });
  deps.plugins?.clearOldLogs(permit.sessionId,permit.runId,assistantEntryId);
  return result;
}
