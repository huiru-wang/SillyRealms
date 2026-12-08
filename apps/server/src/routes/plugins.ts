import { Hono } from 'hono';
import { z } from 'zod';
import { success, readJson } from '../http/response.js';
import { readMultipart } from '../http/multipart.js';
import { AppError, ERRORS } from '../errors.js';
import type { PluginUsecases } from '../usecases/plugins/index.js';
import { requireSessionAccess, type SessionAccessCheck } from '../http/session-access.js';
import type { SessionService } from '../modules/sessions/service.js';
import { MAX_PLUGIN_ZIP, type PluginService } from '../modules/plugins/service.js';

export function createPluginRoutes(plugins: PluginService, usecases: PluginUsecases, access: {
  sessions: Pick<SessionService, 'exists'>; canAccessSession?: SessionAccessCheck; shutdownSignal?: AbortSignal; catalogChanged?:()=>void;
}) {
  const routes = new Hono();
  const path = '/:publisher/:name';
  const toggle = z.object({ enabled: z.boolean() }).strict();
  const key = z.string().min(1).max(256);
  routes.get('/', (c) => success(c, { items: plugins.list() }));
  routes.get('/stage-components', c => success(c, {plugins:plugins.components()}));
  routes.post('/install', async c => {
    const form = await readMultipart(c.req.raw, MAX_PLUGIN_ZIP + 8192);
    const file = form.get('file');
    if (!file || typeof file === 'string' || form.getAll('file').length !== 1)
      throw new AppError('INVALID_REQUEST', '请选择一个插件 ZIP 文件');
    if (file.size > MAX_PLUGIN_ZIP) throw new AppError('PAYLOAD_TOO_LARGE');
    const confirmations = form.getAll('confirmation');
    if (confirmations.length > 1) throw new AppError('INVALID_REQUEST');
    const confirmation = z.string().regex(/^[0-9a-f]{64}$/).optional().parse(confirmations[0]);
    const result = await usecases.install(new Uint8Array(await file.arrayBuffer()), confirmation);
    if (result.kind === 'confirmation') {
      const errorCode = 'PLUGIN_OVERWRITE_CONFIRMATION';
      return c.json({success:false, errorCode, errorMessage:ERRORS[errorCode].message, data:result.conflict}, 409);
    }
    access.catalogChanged?.();
    return success(c, {item:result.item}, result.kind === 'installed' ? 201 : 200);
  });
  routes.post(path + '/retry', async (c) => {
    await plugins.retry(c.req.param('publisher') + '/' + c.req.param('name'));
    access.catalogChanged?.();
    return success(c, {});
  });
  const identifier = z.string().min(1).refine(value => value === value.trim());
  const runQuery = z.object({sessionId: identifier, runId: identifier}).strict();
  routes.post(path + '/run-data/query', async c => {
    const { sessionId, runId } = runQuery.parse(await readJson(c));
    await requireSessionAccess(access.sessions, sessionId, c.req.raw, access.canAccessSession, access.shutdownSignal);
    c.req.raw.signal.throwIfAborted();
    return success(c, usecases.queryRunData(c.req.param('publisher') + '/' + c.req.param('name'), sessionId, runId));
  });
  routes.use(path + '/*', async (c, next) => {
    plugins.requirePlugin(c.req.param('publisher') + '/' + c.req.param('name'));
    await next();
  });
  routes.patch(path + '/enabled', async (c) => {
    plugins.enable(
      c.req.param('publisher') + '/' + c.req.param('name'),
      toggle.parse(await readJson(c)).enabled,
    );
    access.catalogChanged?.();
    return success(c, {});
  });
  routes.patch(path + '/audit', async (c) => {
    plugins.configureAudit(
      c.req.param('publisher') + '/' + c.req.param('name'),
      toggle.parse(await readJson(c)).enabled,
    );
    return success(c, {});
  });
  routes.delete(path + '/audit', (c) => {
    plugins.clearLogs(c.req.param('publisher') + '/' + c.req.param('name'));
    return success(c, {});
  });
  routes.get(path + '/setting', (c) =>
    success(c, { items: plugins.setting(c.req.param('publisher') + '/' + c.req.param('name')) }),
  );
  async function checkKvAccess(id: string, sessionId: string | undefined, request: Request) {
    if (sessionId === undefined) return; // The management settings surface is bound to its selected package.
    await requireSessionAccess(access.sessions, identifier.parse(sessionId), request, access.canAccessSession, access.shutdownSignal);
    request.signal.throwIfAborted();
    plugins.requireStagePlugin(id);
  }
  routes.get(path + '/kv', async c => {
    const id = c.req.param('publisher') + '/' + c.req.param('name');
    await checkKvAccess(id, c.req.query('sessionId'), c.req.raw);
    const pattern = c.req.query('pattern');
    return success(c, pattern === undefined
      ? {value: plugins.getValue(id, key.parse(c.req.query('key')))}
      : plugins.listValues(id, key.parse(pattern)));
  });
  routes.put(path + '/kv', async c => {
    const body = z.object({key, value: z.json()}).strict().parse(await readJson(c));
    const id = c.req.param('publisher') + '/' + c.req.param('name');
    await checkKvAccess(id, c.req.query('sessionId'), c.req.raw);
    plugins.setValue(id, body.key, body.value);
    return success(c, {});
  });
  return routes;
}
