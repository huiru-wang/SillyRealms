import type { TransactionRunner } from '../infrastructure/database/transaction.js';
import type { Services } from './services.js';
import type { EventHub } from '../infrastructure/events/event-hub.js';
import { createAgent as createPiAgent, createPresetOperations } from '../domains/agent/index.js';
import { resolveStageCaller } from './stage-caller.js';
import type { ResolveStageCaller } from '../shared/stage-binding.js';
import { requireNarrativeModelId } from '../shared/narrative-model.js';
import { createImage, createTts } from '../domains/capabilities/index.js';
import { createRuntime } from '../domains/threads/index.js';
import { createTurnService } from './turn.js';
import { AppError } from '../platform/errors.js';
import {
  createModelConfigUsecases,
  createModelOps,
  createTestModel,
  resolveModelProxy,
} from '../domains/models/index.js';
import {
  worldVariables,
  createWorldUpdates,
  createDeleteWorld,
  createExportWorld,
  createInstallInitialWorld,
  createManualWorldImport,
} from '../domains/worlds/index.js';
import { createPluginUsecases } from '../domains/plugins/index.js';
import { createImportTheme } from '../domains/themes/index.js';
import { createInitialize } from '../domains/initialize/index.js';
import { createStateUsecase } from '../domains/state/index.js';
import { createSessionUsecase } from '../domains/sessions/index.js';

/** Application flows are composed here; no usecase opens or retains a database connection. */
export function createUsecases({
  services,
  transaction,
  events,
}: {
  services: Services;
  transaction: TransactionRunner;
  events: EventHub;
}) {
  const { catalog, registry } = services;
  const { worlds, sessions, settings } = services;
  const installWorld = createInstallInitialWorld({ worlds });
  const worldUpdates = createWorldUpdates({ worlds, sessions, cache: services.cache, events });
  const context = createTurnService(services);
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
  const stageCaller: ResolveStageCaller = (binding, worldId) => resolveStageCaller(binding, worldId, services.plugins);
  const presets = createPresetOperations(services.agents, (id) => sessions.countByAgentId(id), transaction);
  async function previewPreset(document: unknown, sessionId: string, input: string, signal: AbortSignal) {
    const session = sessions.require(sessionId);
    const definition = services.agents.validateDraft(document);
    const agent = createAgent(requireNarrativeModelId(session.runtimeConfig.apiModelConfigId));
    const throughEntryId = services.threads.previewTip({ sessionId, threadId: 'main' });
    const { prepared } = await context.prepareTurn({
      definition,
      input,
      session,
      threadId: 'main',
      throughEntryId,
      signal,
    });
    const result = await context.preview(prepared, { agent });
    return { ...result, remainingTokens: result.inputLimit - result.totalTokens };
  }
  const modelConfigs = createModelConfigUsecases({
    ...services,
    catalog,
    isChatConfigReferenced: (id) => settings.getOptional()?.defaultApiModelConfigId === id || sessions.usesModel(id),
  });
  const importTheme = createImportTheme(services);
  const modelOps = createModelOps(services.models, registry, modelConfigs, fetch, readProxyUrl);
  return {
    presets,
    previewPreset,
    extensions: () => ({
      ...services.agents.extensions(),
      variables: [...new Set([...worldVariables, ...services.providers.variables])].sort(),
    }),
    modelConfigs,
    modelOps,
    image: createImage({ ...services, modelOps, events, resolveStageCaller: stageCaller }),
    tts: createTts({ ...services, modelOps, events, resolveStageCaller: stageCaller }),
    worldUpdates,
    context,
    createAgent,
    runtime: createRuntime({ ...services, context, createAgent, events, resolveStageCaller: stageCaller }),
    createSession: createSessionUsecase({
      agents: services.agents,
      worlds,
      sessions,
      settings,
      models: services.models,
      state: services.state,
      transaction,
      events,
    }),
    testModel: createTestModel({ ...services, catalog, registry, readProxyUrl }),
    listProviders: () => catalog.listProviders(),
    initialize: createInitialize({
      settings,
      worlds,
      cleanAssetBatches: services.assets.cleanAbandonedBatches,
      initializePlugins: () => services.plugins.initialize(),
      initializeThemes: async () => {
        for (const { id, file, readBytes } of services.initialThemes) {
          await services.themes.initializePackage(id, async () => importTheme(file, await readBytes(), id));
        }
      },
      initialWorlds: services.initialWorlds,
      installWorld,
      transaction,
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
