import { DEFAULT_LOCALE } from '@sillyrealms/sdk/locale';
import type { TransactionRunner } from '../../infrastructure/database/transaction.js';
import { resourceError, type InitialWorld } from '../../infrastructure/initial-data/catalog.js';
import type { PresetService } from '../presets/index.js';
import type { SettingsService } from '../settings/index.js';
import type { WorldService } from '../worlds/index.js';
import type { createInstallInitialWorld } from '../worlds/index.js';

type Dependencies = {
  presets: Pick<PresetService, 'ensureBuiltins' | 'defaultReplyAssistId'>;
  settings: Pick<SettingsService, 'ensure'>;
  worlds: Pick<WorldService, 'exists' | 'importCandidates'>;
  initializePlugins?: () => Promise<void>;
  initialWorlds: readonly InitialWorld[];
  installWorld: ReturnType<typeof createInstallInitialWorld>;
  transaction: TransactionRunner;
};

export function createInitialize({ presets, settings, worlds, initializePlugins, initialWorlds, installWorld, transaction }: Dependencies) {
  return async () => {
    await initializePlugins?.();
    const defaults = transaction(() => settings.ensure({
      locale: DEFAULT_LOCALE, defaultPresetId: presets.ensureBuiltins(), defaultReplyAssistPresetId: presets.defaultReplyAssistId, defaultApiModelConfigId: null,
    }));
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
