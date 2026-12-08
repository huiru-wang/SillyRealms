import type { TransactionRunner } from './infrastructure/database/transaction.js';
import type { Services } from './services.js';
import type { EventHub } from './infrastructure/events/event-hub.js';
import { PiClient } from './infrastructure/model/adapters/pi/client.js';
import { mosiModels } from './infrastructure/model/adapters/mosi.js';
import { minimaxCnModels } from './infrastructure/model/adapters/minimax-cn.js';
import { novelAiModels } from './infrastructure/model/adapters/novelai.js';
import { createModelCatalog } from './infrastructure/model/catalog.js';
import type { ModelClient } from './infrastructure/model/client.js';
import { createReplyAssist } from './usecases/reply-assist/index.js';
import { createNarrativeUsecases } from './usecases/narrative/index.js';
import { speechModels } from './infrastructure/model/adapters/speech/index.js';
import { createTts } from './usecases/capabilities/index.js';
import { createTestModel } from './usecases/models/test-model.js';
import { createModelConfigUsecases } from './usecases/models/model-config.js';
import { createDeletePreset } from './usecases/delete-preset.js';
import { createDeleteWorld } from './usecases/worlds/delete-world.js';
import { createExportWorld } from './usecases/worlds/export-world.js';
import { createPluginUsecases } from './usecases/plugins/index.js';
import { createImportTheme } from './usecases/import-theme.js';
import { createManualWorldImport } from './usecases/worlds/manual-world-import.js';
import { createInstallInitialWorld } from './usecases/worlds/import-world.js';
import { createInitialize } from './usecases/initialize.js';
import { createStateUsecase } from './usecases/state.js';
import { createWorldUpdates } from './usecases/world-updates/index.js';
import { createSessionUsecase } from './usecases/create-session.js';

/** Application flows are composed here; no usecase opens or retains a database connection. */
export function createUsecases({ services, transaction, events, modelClient: suppliedClient }: {
  services: Services; transaction: TransactionRunner; events: EventHub; modelClient?: ModelClient;
}) {
  const pi = new PiClient();
  const modelClient = suppliedClient ?? pi;
  const catalog = createModelCatalog(pi, [mosiModels, minimaxCnModels, ...speechModels.declarations, novelAiModels]);
  const { worlds, sessions, presets, settings } = services;
  const tts = createTts({...services, resolve: speechModels.resolve});
  const installWorld = createInstallInitialWorld({ worlds, settings });
  const storageFailure = new AbortController();
  const worldUpdates = createWorldUpdates({ worlds, sessions, cache: services.cache, events });
  return {
    storageFailure: storageFailure.signal, worldUpdates,
    createSession: createSessionUsecase({ worlds, sessions, state: services.state, transaction, events }),
    replyAssist: createReplyAssist({ ...services, modelClient, events }),
    narrative: createNarrativeUsecases({ ...services, events, modelClient, transaction, onStorageFailure: error => storageFailure.abort(error) }),
    capabilities: {tts},
    testModel: createTestModel({...services, modelClient, speech: {probe: speechModels.probe, synthesize: tts.synthesize}}),
    listProviders: catalog.listProviders,
    modelConfigs: createModelConfigUsecases({ ...services, catalog }),
    initialize: createInitialize({ presets, settings, worlds, initializePlugins: () => services.plugins.initialize(), initialWorlds: services.initialWorlds, installWorld, transaction }),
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
