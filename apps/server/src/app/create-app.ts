import { mountRoutes } from './mount.js';
import { Hono } from 'hono';
import { localWebOrigins } from '../../../../scripts/local-network.mjs';
import { runtimeConfig } from '../platform/http/runtime-config.js';
import type { EventHub } from '../infrastructure/events/event-hub.js';
import type { SessionAccessCheck } from './session-access.js';
import { errorHandler, failure } from '../platform/http/response.js';
import { allowApiOrigin, parseWebOrigin } from '../platform/http/origin.js';
import type { Services } from './services.js';
import type { Usecases } from './usecases.js';

export type AppOptions = {
  events: EventHub;
  webOrigin?: string;
  stageOrigin?: string;
  debug?: boolean;
  canAccessSession?: SessionAccessCheck;
  services: Services;
  usecases: Usecases;
};

export function createApp(options: AppOptions) {
  const { usecases, webOrigin, stageOrigin, debug } = options;
  const trustedWebOrigin = parseWebOrigin(webOrigin ?? 'http://127.0.0.1:5176');
  const config = runtimeConfig({ webOrigin: trustedWebOrigin, stageOrigin, debug });
  // Vite preserves the Web Host header when proxying /api. Only pair known local listeners.
  const localConfigs = new Map((webOrigin === undefined && stageOrigin === undefined ? localWebOrigins() : [])
    .map(origin => [origin, runtimeConfig({ webOrigin: origin, debug })]));
  const app = new Hono();
  const shutdown = new AbortController(), streams = new AbortController();
  usecases.storageFailure.addEventListener('abort', () => {
    shutdown.abort('STORAGE_UNAVAILABLE');
    streams.abort();
  }, { once: true });
  let stopping = false;
  let closing: Promise<void> | undefined;
  app.use('*', async (c, next) => {
    if (usecases.storageFailure.aborted) return failure(c, 'STORAGE_UNAVAILABLE');
    if (stopping) return failure(c, 'SERVER_SHUTTING_DOWN');
    await next();
  });
  app.use('/api/*', async (c, next) => {
    if (!allowApiOrigin(c.req.header('origin'), c.req.url, c.req.method, trustedWebOrigin)) return failure(c, 'ORIGIN_NOT_ALLOWED');
    await next();
  });
  app.onError(errorHandler);
  app.notFound(c => failure(c, 'NOT_FOUND'));
  mountRoutes(app, options, shutdown.signal, streams.signal, origin => localConfigs.get(origin) ?? config);
  return Object.assign(app, { shutdown: (): Promise<void> => {
    if (closing) return closing;
    stopping = true;
    shutdown.abort();
    // Keep SSE alive until every accepted run has saved its already received body and published its terminal event.
    closing = Promise.all([usecases.narrative.shutdown(), usecases.replyAssist.shutdown(), usecases.worldUpdates.shutdown()]).then(() => {}).finally(() => streams.abort());
    return closing;
  } });
}
