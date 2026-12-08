import { AppError } from '../platform/errors.js';
import { projectStage } from '../domains/worlds/index.js';
import { projectSession } from '../domains/sessions/index.js';
import type { Hono } from 'hono';
import type { RuntimeConfig } from '../platform/http/runtime-config.js';
import { success } from '../platform/http/response.js';
import { bindSessionAccess } from './session-access.js';
import type { AppOptions } from './create-app.js';
import { createPluginRoutes } from '../domains/plugins/routes.js';
import { createThemeRoutes } from '../domains/themes/routes.js';
import { createMarkdownStyleRoutes } from '../domains/markdown-styles/routes.js';
import { createCapabilityRoutes } from '../domains/capabilities/routes.js';
import { createModelRoutes, createProviderRoutes } from '../domains/models/routes.js';
import { createReplyAssistRoutes } from '../domains/reply-assist/routes.js';
import { createNarrativeRoutes } from '../domains/narrative/routes.js';
import { createPresetRoutes } from '../domains/presets/routes.js';
import { createSessionRoutes } from '../domains/sessions/routes.js';
import { createSettingsRoutes } from '../domains/settings/routes.js';
import { createStateRoutes } from '../domains/state/routes.js';
import { createWorldRoutes } from '../domains/worlds/routes.js';

export function mountRoutes(
  app: Hono,
  { events, services, usecases, canAccessSession }: AppOptions,
  shutdownSignal: AbortSignal,
  streamShutdownSignal: AbortSignal,
  deploymentFor: (origin: string) => RuntimeConfig,
) {
  const access = bindSessionAccess(services.sessions, canAccessSession, shutdownSignal);
  app.get('/health', c => success(c, { ok: true }));
  app.get('/api/v1/runtime/config', async c => {
    c.header('Cache-Control', 'no-store');
    if (new URL(c.req.url).search) throw new AppError('INVALID_REQUEST');
    return success(c, deploymentFor(new URL(c.req.url).origin));
  });
  app.route('/api/v1/plugins', createPluginRoutes(services.plugins, usecases.plugins, {
    requireSession: access,
    catalogChanged: () => events.broadcast({ event: 'plugins.catalog.updated', data: {} }),
  }));
  app.route('/api/v1/presets', createPresetRoutes(services.presets, usecases.deletePreset, presetId => {
    for (const { id } of services.sessions.listUsingPreset(presetId)) {
      events.publish(id, { event: 'session.configuration.updated', data: { sessionId: id } });
    }
  }));
  app.route('/api/v1', createCapabilityRoutes(usecases.capabilities.tts, shutdownSignal));
  app.route('/api/v1/api-model-configs', createModelRoutes(
    services.models, services.credentials, usecases.modelConfigs, usecases.testModel, shutdownSignal,
  ));
  app.route('/api/v1/providers', createProviderRoutes({ listProviders: usecases.listProviders }));
  app.route('/api/v1/sessions', createReplyAssistRoutes({ replyAssist: usecases.replyAssist, access, shutdownSignal }));
  app.route('/api/v1/sessions', createNarrativeRoutes({
    narrative: usecases.narrative, access, shutdownSignal,
    stage(id, origin) {
      const session = services.sessions.require(id);
      services.cache.assertWorldRead(session.worldId);
      const world = services.worlds.require(session.worldId);
      return { session: projectSession(session, world), world: projectStage(world, services.worlds.contentKey(world.id)),
        deployment: deploymentFor(origin) };
    },
  }));
  app.route('/api/v1/themes', createThemeRoutes(services.themes, usecases.importTheme));
  app.route('/api/v1/markdown-styles', createMarkdownStyleRoutes(services.markdownStyles));
  app.route('/api/v1/app-settings', createSettingsRoutes(services.settings));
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
