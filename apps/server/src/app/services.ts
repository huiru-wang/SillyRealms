import { createAssetService } from '../module/assets/service.js';
import { join } from 'node:path';
import { PluginService, pluginMediaReader } from '../domains/plugins/index.js';
import { createThemeFiles } from '../domains/themes/index.js';
import { MarkdownStyles } from '../domains/markdown-styles/index.js';
import { loadInitialData } from '../infrastructure/initial-data/catalog.js';
import { RuntimeCache } from '../infrastructure/cache/index.js';
import type { DatabaseSync } from 'node:sqlite';
import { CredentialService, type CredentialStore } from '../domains/credentials/index.js';
import { projectModels, ModelCatalog, ModelService } from '../domains/models/index.js';
import { ProviderRegistry } from '../domains/context/index.js';
import { AgentCatalog } from '../domains/agent/index.js';
import { ThreadService } from '../domains/threads/index.js';
import { SessionService } from '../domains/sessions/index.js';
import { SettingsService } from '../domains/settings/index.js';
import { StateService } from '../domains/state/index.js';
import { WorldService, worldMaterialTool } from '../domains/worlds/index.js';

/** Explicit composition of the business services; storage stays inside each module. */
export function createServices(
  database: DatabaseSync,
  dataRoot: string,
  credentialStore?: CredentialStore,
  initialData = loadInitialData(),
  registry = projectModels(),
) {
  const cache = new RuntimeCache();
  const credentials = new CredentialService(dataRoot, credentialStore);
  const catalog = new ModelCatalog(registry);
  const models = new ModelService(database);
  const agents: AgentCatalog = new AgentCatalog(
    database,
    initialData.agents,
    () => settings.getOptional()?.defaultAgentId ?? 'narrative',
    { tools: [worldMaterialTool] },
  );
  const threads = new ThreadService(database, cache);
  const settings = new SettingsService(database, { models, requireAgent: (id) => agents.require(id) });
  const worlds = new WorldService(database, { cache }, dataRoot);
  const sessions = new SessionService(database, { worlds, agents, threads, models, catalog, cache });
  const state = new StateService({ worlds, sessions });
  const plugins = new PluginService(database, join(dataRoot, 'plugins'), initialData.plugins ?? []);
  const readPluginMedia = pluginMediaReader(dataRoot);
  return {
    registry,
    catalog,
    assets: createAssetService(worlds, plugins, readPluginMedia, dataRoot),
    readPluginMedia,
    plugins,
    themes: createThemeFiles(dataRoot, initialData.basicThemeColors),
    markdownStyles: new MarkdownStyles(dataRoot),
    initialThemes: initialData.themes ?? [],
    initialWorlds: initialData.worlds,
    cache,
    credentials,
    agents,
    providers: new ProviderRegistry(),
    threads,
    models,
    settings,
    worlds,
    sessions,
    state,
  };
}

export type Services = ReturnType<typeof createServices>;
