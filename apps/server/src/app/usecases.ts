import { createNarrativeAgent } from '../domains/agent/index.js';
import type { TransactionRunner } from '../infrastructure/database/transaction.js';
import type { Services } from './services.js';
import type { EventHub } from '../infrastructure/events/event-hub.js';
import { createPiModels } from '../infrastructure/model/adapters/pi/binding.js';
import { mosiModels } from '../infrastructure/model/adapters/mosi.js';
import { minimaxCnModels } from '../infrastructure/model/adapters/minimax-cn.js';
import { novelAiModels } from '../infrastructure/model/adapters/novelai.js';
import { createModelCatalog } from '../infrastructure/model/catalog.js';
import type { ModelClient } from '../infrastructure/model/client.js';
import { createNarrativeUsecases } from '../domains/narrative/index.js';
import { speechModels } from '../infrastructure/model/adapters/speech/index.js';
import { createTts } from '../domains/capabilities/index.js';
import { createModelConfigUsecases, createTestModel } from '../domains/models/index.js';
import { createDeletePreset } from '../domains/presets/index.js';
import { createDeleteWorld, createExportWorld, createInstallInitialWorld, createManualWorldImport } from '../domains/worlds/index.js';
import { createPluginUsecases } from '../domains/plugins/index.js';
import { createImportTheme } from '../domains/themes/index.js';
import { createInitialize } from '../domains/initialize/index.js';
import { createStateUsecase } from '../domains/state/index.js';
import { createWorldUpdates } from '../domains/world-updates/index.js';
import { createSessionUsecase } from '../domains/sessions/index.js';

/** Application flows are composed here; no usecase opens or retains a database connection. */
export function createUsecases({ services, transaction, events, modelClient: suppliedClient,
  piModels = createPiModels(), narrativeAgentSessionId }: {
  services: Services; transaction: TransactionRunner; events: EventHub; modelClient?: ModelClient;
  piModels?: ReturnType<typeof createPiModels>; narrativeAgentSessionId?: string;
}) {
  const pi = piModels.client;
  const agent = narrativeAgentSessionId ? createNarrativeAgent(piModels.bindRequest) : undefined;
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
    narrative: createNarrativeUsecases({ ...services, events, modelClient, transaction,
      agentForSession: sessionId => sessionId === narrativeAgentSessionId ? agent : undefined,
      onStorageFailure: error => storageFailure.abort(error) }),
    capabilities: {tts},
    testModel: createTestModel({...services, modelClient, speech: {probe: speechModels.probe, synthesize: tts.synthesize}}),
    listProviders: catalog.listProviders,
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
