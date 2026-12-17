import { DEFAULT_LOCALE } from '@sillyrealms/sdk/locale';
import type { TransactionRunner } from '../../infrastructure/database/transaction.js';
import { resourceError, type InitialWorld } from '../../infrastructure/initial-data/catalog.js';
import type { SettingsService } from '../settings/index.js';
import type { WorldService } from '../worlds/index.js';
import type { createInstallInitialWorld } from '../worlds/index.js';

type Dependencies = {
  settings: Pick<SettingsService, 'ensure' | 'getOptional' | 'update'>;
  worlds: Pick<WorldService, 'exists' | 'importCandidates'>;
  initializeThemes?: () => Promise<void>;
  cleanAssetBatches?: () => Promise<void>;
  initializePlugins?: () => Promise<void>;
  initialWorlds: readonly InitialWorld[];
  installWorld: ReturnType<typeof createInstallInitialWorld>;
  transaction: TransactionRunner;
};

export function createInitialize({ settings, worlds, cleanAssetBatches, initializePlugins, initializeThemes, initialWorlds, installWorld, transaction }: Dependencies) {
  return async () => {
    await cleanAssetBatches?.();
    await initializePlugins?.();
    await initializeThemes?.();
    const defaults = transaction(() => {
      return settings.ensure({
        locale: DEFAULT_LOCALE, defaultApiModelConfigId: null,
      });
    });
    for (const { id, name, file, readBytes } of initialWorlds) {
      if (name ? worlds.importCandidates(id, name).length : worlds.exists(id)) continue;
      try {
        await installWorld({ format: 'zip', bytes: await readBytes() }, id, name);
      } catch (error) {
        throw resourceError('worlds/' + file + ' (' + id + ', data path worlds/' + id + ')', error);
      }
    }
    return defaults;
  };
}

export type Initialize = ReturnType<typeof createInitialize>;
