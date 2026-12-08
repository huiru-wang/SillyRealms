import { AppError } from '../../errors.js';
import type { TransactionRunner } from '../../infrastructure/database/transaction.js';
import type { PluginService } from '../../modules/plugins/service.js';
import type { SessionService } from '../../modules/sessions/service.js';

export type PluginDependencies = {
  plugins: PluginService;
  sessions: Pick<SessionService, 'executionId'>;
};

export function createQueryPluginRunData({ plugins, sessions }: PluginDependencies, transaction: TransactionRunner) {
  return (pluginId: string, sessionId: string, runId: string) => transaction(() => {
    plugins.requireStagePlugin(pluginId);
    if (!sessions.executionId(sessionId, runId)) throw new AppError('RUN_NOT_FOUND');
    return plugins.runRecord(pluginId, sessionId, runId);
  });
}
