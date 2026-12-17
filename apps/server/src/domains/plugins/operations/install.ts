import type { TransactionRunner } from '../../../infrastructure/database/transaction.js';
import type { PluginService, InstallConfirmation } from '../service.js';

export type InstallationServices = {
  plugins: PluginService;
};

export function createInstallPlugin({plugins}: InstallationServices, transaction: TransactionRunner) {
  return async (bytes: Uint8Array, confirmation?: InstallConfirmation) => {
    const stage = await plugins.stageInstall(bytes);
    try {
      return await plugins.installStaged(stage, confirmation, register => transaction(register));
    } finally {
      await stage.cleanup();
    }
  };
}
