import { createAssetRoutes } from '../module/assets/routes.js';
import { createCapabilityRoutes } from '../domains/capabilities/routes.js';
import { createNarrativeRoutes } from '../domains/narrative/routes.js';
import { AppError } from '../platform/errors.js';
import { createSessionDetailQuery } from '../module/session-detail/index.js';
import { createSessionDetailRoutes } from '../module/session-detail/routes.js';
import type { Hono } from 'hono';
import type { RuntimeConfig } from '../platform/http/runtime-config.js';
import { success } from '../platform/http/response.js';
import { bindSessionAccess } from './session-access.js';
import type { AppOptions } from './create-app.js';
import { createPluginRoutes } from '../domains/plugins/routes.js';
import { createThemeRoutes } from '../domains/themes/routes.js';
import { createMarkdownStyleRoutes } from '../domains/markdown-styles/routes.js';
import { createModelRoutes, createProviderRoutes } from '../domains/models/routes.js';
import { createPresetRoutes } from '../domains/presets/routes.js';
import { createSessionRoutes } from '../domains/sessions/routes.js';
import { createSettingsRoutes } from '../domains/settings/routes.js';
import { createStateRoutes } from '../domains/state/routes.js';
import { createWorldRoutes } from '../domains/worlds/routes.js';

export function mountAssetRoutes(app: Hono, services: Pick<AppOptions['services'], 'worlds' | 'readPluginMedia' | 'assets'>) {
  app.route('/api/v1/assets', createAssetRoutes(services.worlds, services.readPluginMedia, services.assets));
}

export function mountRoutes(
  app: Hono,
  { events, services, usecases, canAccessSession }: AppOptions,
  shutdownSignal: AbortSignal,
  streamShutdownSignal: AbortSignal,
  deploymentFor: (origin: string) => RuntimeConfig,
) {
  const access = bindSessionAccess(services.sessions, canAccessSession, shutdownSignal);
  app.get('/health', c => success(c, { ok: true }));
  app.get('/api/v1/deployment', async c => {
    c.header('Cache-Control', 'no-store');
    if (new URL(c.req.url).search) throw new AppError('INVALID_REQUEST');
    return success(c, deploymentFor(new URL(c.req.url).origin));
  });
  function presetChanged(presetId: string) {
    for (const { id } of services.sessions.listUsingPreset(presetId)) {
      events.publish(id, { event: 'session.configuration.updated', data: { sessionId: id } });
    }
  }
  app.route('/api/v1/plugins', createPluginRoutes(services.plugins, usecases.plugins, access, presetIds => {
    events.broadcast({ event: 'plugins.catalog.updated', data: {} });
    presetIds?.forEach(presetChanged);
  }));
  app.route('/api/v1/presets', createPresetRoutes(services.presets, usecases.deletePreset, presetChanged));
  app.route('/api/v1/api-model-configs', createModelRoutes(
    services.models, services.credentials, usecases.modelConfigs, usecases.testModel, shutdownSignal, services.catalog, usecases.modelOps.describe,
  ));
  app.route('/api/v1/providers', createProviderRoutes({ listProviders: usecases.listProviders }));
  app.route('/api/v1/capabilities', createCapabilityRoutes(usecases.runAgent, usecases.tts, usecases.image, access, shutdownSignal));
  app.route('/api/v1/sessions', createNarrativeRoutes(usecases.narrative, access, shutdownSignal));
  app.route('/api/v1/sessions', createSessionDetailRoutes(createSessionDetailQuery(services, deploymentFor), access));
  app.route('/api/v1/themes', createThemeRoutes(services.themes, usecases.importTheme));
  app.route('/api/v1/markdown-styles', createMarkdownStyleRoutes(services.markdownStyles));
  app.route('/api/v1/app-settings', createSettingsRoutes(services.settings));
  mountAssetRoutes(app, services);
  app.route('/api/v1/worlds', createWorldRoutes({
    worlds: services.worlds, sessions: services.sessions, cache: services.cache, worldUpdates: usecases.worldUpdates,
    importWorld: usecases.importWorld, exportWorld: usecases.exportWorld,
    deleteWorld: usecases.deleteWorld, access: canAccessSession ? access : undefined,
  }));
  app.route('/api/v1/sessions', createSessionRoutes({
    createSession: usecases.createSession,
    sessions: services.sessions, worlds: services.worlds, events, access, filterByAccess: Boolean(canAccessSession), shutdownSignal, streamShutdownSignal,
  }));
  app.route('/api/v1/state', createStateRoutes({
    state: usecases.state, access, shutdownSignal,
  }));
}
