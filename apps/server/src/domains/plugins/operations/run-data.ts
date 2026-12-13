import { AppError } from '../../../platform/errors.js';
import type { TransactionRunner } from '../../../infrastructure/database/transaction.js';
import type { PluginService } from '../service.js';
import type { SessionService } from '../../sessions/index.js';
import type { EventHub } from '../../../infrastructure/events/event-hub.js';
import type { RunDataChange, RunDataScope } from '../run-data.js';

export type PluginDependencies = {
  plugins: PluginService;
  events: Pick<EventHub, 'publish'>;
  sessions: Pick<SessionService, 'hasRun'>;
};

export function createRunDataOperations({ plugins, sessions, events }: PluginDependencies, transaction: TransactionRunner) {
  function checkScope({ pluginId, sessionId, runId }: RunDataScope) {
    plugins.requireStagePlugin(pluginId);
    if (!sessions.hasRun(sessionId, runId)) throw new AppError('RUN_NOT_FOUND');
  }
  return {
    queryRunData(scope: RunDataScope) {
      return transaction(() => {
        checkScope(scope);
        return plugins.runRecords(scope);
      });
    },
    changeRunData(scope: RunDataScope, change: RunDataChange) {
      const result = transaction(() => {
        checkScope(scope);
        return plugins.changeRunRecord(scope, change);
      });
      events.publish(scope.sessionId, { event: 'plugin.runData.committed', data: { ...scope } });
      return result;
    },
  };
}
