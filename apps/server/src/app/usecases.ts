import type { TransactionRunner } from '../infrastructure/database/transaction.js';
import type { Services } from './services.js';
import type { EventHub } from '../infrastructure/events/event-hub.js';
import { createAgent as createPiAgent } from '../module/agent/index.js';
import { createImage, createTts } from '../domains/capabilities/index.js';
import { createRuntime } from '../domains/threads/index.js';
import { createContextService } from '../domains/context/index.js';
import { AppError } from '../platform/errors.js';
import { createModelConfigUsecases, createModelOps, createTestModel, resolveModelProxy } from '../domains/models/index.js';
import { createWorldUpdates, createDeleteWorld, createExportWorld, createInstallInitialWorld, createManualWorldImport } from '../domains/worlds/index.js';
import { createPluginUsecases } from '../domains/plugins/index.js';
import { createImportTheme } from '../domains/themes/index.js';
import { createInitialize } from '../domains/initialize/index.js';
import { createStateUsecase } from '../domains/state/index.js';
import { createSessionUsecase } from '../domains/sessions/index.js';

/** Application flows are composed here; no usecase opens or retains a database connection. */
export function createUsecases({ services, transaction, events }: {
  services: Services; transaction: TransactionRunner; events: EventHub;
}) {
  const { catalog, registry } = services;
  const { worlds, sessions, settings } = services;
  const installWorld = createInstallInitialWorld({ worlds });
  const worldUpdates = createWorldUpdates({ worlds, sessions, cache: services.cache, events });
  const context = createContextService(services);
  const readProxyUrl = () => settings.getOptional()?.proxyUrl ?? null;
  function createAgent(modelConfigId: string) {
    const config = services.models.require(modelConfigId, 'text-generation');
    const model = catalog.requireChat(config.providerId, config.modelId);
    const streamSimple: typeof registry.streamSimple = (target, context, options) => {
      const proxy = resolveModelProxy(services.models.require(modelConfigId).useProxy, readProxyUrl);
      if (!proxy) return registry.streamSimple(target, context, options);
      return proxy.stream(registry, target, context, options);
    };
    return createPiAgent({ streamSimple }, model, async () => {
      const key = await services.credentials.get(config.credentialRef);
      if (!key?.trim()) throw new AppError('CREDENTIAL_NOT_CONFIGURED');
      return key;
    });
  }
  const modelConfigs = createModelConfigUsecases({ ...services, catalog, isChatConfigReferenced: id =>
    settings.getOptional()?.defaultApiModelConfigId === id || sessions.usesModel(id) });
  const importTheme = createImportTheme(services);
  const modelOps = createModelOps(services.models, registry, modelConfigs, fetch, readProxyUrl);
  return {
    modelConfigs, modelOps, image:createImage({...services, modelOps, events}), tts:createTts({...services, modelOps, events}),
    worldUpdates,context,createAgent,runtime:createRuntime({...services,context,createAgent,events}),
    createSession: createSessionUsecase({ worlds, sessions, settings, models: services.models, state: services.state, transaction, events }),
    testModel: createTestModel({ ...services, catalog, registry, readProxyUrl }),
    listProviders: () => catalog.listProviders(),
    initialize: createInitialize({
      settings, worlds, cleanAssetBatches: services.assets.cleanAbandonedBatches, initializePlugins: () => services.plugins.initialize(),
      initializeThemes: async () => {
        for (const {id, file, readBytes} of services.initialThemes) {
          await services.themes.initializePackage(id, async () => importTheme(file, await readBytes(), id));
        }
      },
      initialWorlds: services.initialWorlds, installWorld, transaction,
    }),
    state: createStateUsecase({ worlds, sessions, state: services.state, transaction, events, cache: services.cache }),
    deleteWorld: createDeleteWorld({ worlds, sessions, transaction, onWorldDeleted: worldUpdates.cancelForWorld }),
    importTheme,
    plugins: createPluginUsecases(services, transaction),
    importWorld: createManualWorldImport({ ...services, events, cancelUpdates: worldUpdates.cancelForWorld }),
    exportWorld: createExportWorld({ worlds }),
  };
}

export type Usecases = ReturnType<typeof createUsecases>;
