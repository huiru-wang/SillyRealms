import { DEFAULT_LOCALE } from '@sillyrealms/sdk/locale';
import type { TransactionRunner } from '../../infrastructure/database/transaction.js';
import { resourceError, type InitialWorld } from '../../infrastructure/initial-data/catalog.js';
import type { SessionService } from '../sessions/index.js';
import type { PresetService } from '../presets/index.js';
import type { SettingsService } from '../settings/index.js';
import type { WorldService } from '../worlds/index.js';
import type { createInstallInitialWorld } from '../worlds/index.js';

type Dependencies = {
  presets: Pick<PresetService, 'ensureBuiltins' | 'prepareV5Reset' | 'restoreDefaultName' | 'delete'>;
  settings: Pick<SettingsService, 'ensure' | 'getOptional' | 'update'>;
  worlds: Pick<WorldService, 'exists' | 'importCandidates' | 'listUsingDefaultPreset' | 'updateManagement' | 'require'>;
  sessions: Pick<SessionService, 'listUsingPreset' | 'update'>;
  initializeThemes?: () => Promise<void>;
  cleanAssetBatches?: () => Promise<void>;
  initializePlugins?: () => Promise<void>;
  initialWorlds: readonly InitialWorld[];
  installWorld: ReturnType<typeof createInstallInitialWorld>;
  transaction: TransactionRunner;
};

export function createInitialize({ presets, settings, worlds, sessions, cleanAssetBatches, initializePlugins, initializeThemes, initialWorlds, installWorld, transaction }: Dependencies) {
  return async () => {
    await cleanAssetBatches?.();
    await initializePlugins?.();
    await initializeThemes?.();
    const defaults = transaction(() => {
      const reset = presets.prepareV5Reset();
      if (reset) {
        const { defaultId, obsoleteIds } = reset;
        const settingsPreset = settings.getOptional()?.defaultPresetId;
        if (settingsPreset && obsoleteIds.includes(settingsPreset)) settings.update({ defaultPresetId: defaultId });
        for (const id of obsoleteIds) {
          for (const world of worlds.listUsingDefaultPreset(id)) {
            worlds.updateManagement(world.id, { defaultPresetId: defaultId, expectedRevision: worlds.require(world.id).revision });
          }
          for (const session of sessions.listUsingPreset(id)) {
            sessions.update(session.id, { runtimeConfig: { narrativePresetId: defaultId } });
          }
          presets.delete(id);
        }
        if (reset.resetName) presets.restoreDefaultName();
      }
      return settings.ensure({
        locale: DEFAULT_LOCALE, defaultPresetId: presets.ensureBuiltins(), defaultApiModelConfigId: null,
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
