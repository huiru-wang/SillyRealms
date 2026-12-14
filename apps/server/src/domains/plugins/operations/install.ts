import type { TransactionRunner } from '../../../infrastructure/database/transaction.js';
import type { PresetService } from '../../presets/index.js';
import type { PluginService, InstallConfirmation } from '../service.js';

export type InstallationServices = {
  plugins: PluginService;
  presets: Pick<PresetService, 'existingIds' | 'importFromPlugin'>;
};

export function createInstallPlugin({plugins, presets}: InstallationServices, transaction: TransactionRunner) {
  return async (bytes: Uint8Array, confirmation?: InstallConfirmation) => {
    const stage = await plugins.stageInstall(bytes);
    try {
      const selected = new Set(confirmation?.selectedPresetIds);
      return await plugins.installStaged(stage, confirmation, ids => presets.existingIds(ids), (register, pkg) => {
        transaction(() => {
          register();
          for (const {id, document} of pkg.presets) {
            if (selected.has(id)) presets.importFromPlugin(id, pkg.manifest.id, document);
          }
        });
      });
    } finally {
      await stage.cleanup();
    }
  };
}
