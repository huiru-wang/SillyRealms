import type { TransactionRunner } from '../../infrastructure/database/transaction.js';
import { createInstallPlugin } from './install.js';
import { createQueryPluginRunData, type PluginDependencies } from './query-run-data.js';

export { NarrativeSplitter, splitNarrative } from './stream-splitter.js';

export function createPluginUsecases(services: PluginDependencies, transaction: TransactionRunner) {
  return {
    install: createInstallPlugin(services.plugins),
    queryRunData: createQueryPluginRunData(services, transaction),
  };
}

export type PluginUsecases = ReturnType<typeof createPluginUsecases>;
