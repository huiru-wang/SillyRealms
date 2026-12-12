import type { TransactionRunner } from '../infrastructure/database/transaction.js';
import type { Services } from './services.js';
import type { EventHub } from '../infrastructure/events/event-hub.js';
import { createAgent as createPiAgent } from '../module/agent/index.js';
import { createRunAgent } from '../domains/capabilities/index.js';
import { createNarrative } from '../domains/narrative/index.js';
import { createContextService } from '../domains/context/index.js';
import { AppError } from '../platform/errors.js';
import { builtinModels } from '@earendil-works/pi-ai/providers/all';
import { ModelCatalog, createModelConfigUsecases, createTestModel } from '../domains/models/index.js';
import { createDeletePreset } from '../domains/presets/index.js';
import { createDeleteWorld, createExportWorld, createInstallInitialWorld, createManualWorldImport } from '../domains/worlds/index.js';
import { createPluginUsecases } from '../domains/plugins/index.js';
import { createImportTheme } from '../domains/themes/index.js';
import { createInitialize } from '../domains/initialize/index.js';
import { createStateUsecase } from '../domains/state/index.js';
import { createWorldUpdates } from '../domains/world-updates/index.js';
import { createSessionUsecase } from '../domains/sessions/index.js';

/** Application flows are composed here; no usecase opens or retains a database connection. */
export function createUsecases({ services, transaction, events, registry = builtinModels() }: {
  services: Services; transaction: TransactionRunner; events: EventHub; registry?: ReturnType<typeof builtinModels>;
}) {
  const catalog = new ModelCatalog(registry);
  const { worlds, sessions, presets, settings } = services;
  const installWorld = createInstallInitialWorld({ worlds, settings });
  const worldUpdates = createWorldUpdates({ worlds, sessions, cache: services.cache, events });
  const context = createContextService(services);
  function createAgent(modelConfigId: string) {
    const config = services.models.require(modelConfigId, 'text-generation');
    const model = catalog.requireChat(config.providerId, config.modelId);
    return createPiAgent(registry, model, async () => {
      const key = await services.credentials.get(config.credentialRef);
      if (!key?.trim()) throw new AppError('CREDENTIAL_NOT_CONFIGURED');
      return key;
    });
  }
  return {
    worldUpdates, context, createAgent, runAgent: createRunAgent({ ...services, context, createAgent, events }),
    narrative: createNarrative({ context, createAgent, sessions, presets, cache: services.cache, events }),
    createSession: createSessionUsecase({ worlds, sessions, settings, models: services.models, state: services.state, transaction, events }),
    testModel: createTestModel({ ...services, catalog, registry }),
    listProviders: () => catalog.listProviders(),
    modelConfigs: createModelConfigUsecases({ ...services, catalog }),
    initialize: createInitialize({ presets, settings, worlds, sessions, initializePlugins: () => services.plugins.initialize(), initialWorlds: services.initialWorlds, installWorld, transaction }),
    state: createStateUsecase({ worlds, sessions, state: services.state, transaction, events, cache: services.cache }),
    deleteWorld: createDeleteWorld({ worlds, sessions, transaction, onWorldDeleted: worldUpdates.cancelForWorld }),
    importTheme: createImportTheme(services),
    plugins: createPluginUsecases(services, transaction),
    importWorld: createManualWorldImport({ ...services, events, cancelUpdates: worldUpdates.cancelForWorld }),
    exportWorld: createExportWorld({ worlds }),
    deletePreset: createDeletePreset(services, transaction),
  };
}

export type Usecases = ReturnType<typeof createUsecases>;
