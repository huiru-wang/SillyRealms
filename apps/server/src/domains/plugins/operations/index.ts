import type { TransactionRunner } from '../../../infrastructure/database/transaction.js';
import { createInstallPlugin } from './install.js';
import { createRunDataOperations, type PluginDependencies } from './run-data.js';

export function createPluginUsecases(services: PluginDependencies, transaction: TransactionRunner) {
  return {
    install: createInstallPlugin(services.plugins),
    ...createRunDataOperations(services, transaction),
  };
}

export type PluginUsecases = ReturnType<typeof createPluginUsecases>;
