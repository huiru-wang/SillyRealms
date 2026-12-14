import type { TransactionRunner } from '../../../infrastructure/database/transaction.js';
import { createInstallPlugin, type InstallationServices } from './install.js';

export function createPluginUsecases(services: InstallationServices, transaction: TransactionRunner) {
  return { install: createInstallPlugin(services, transaction) };
}

export type PluginUsecases = ReturnType<typeof createPluginUsecases>;
