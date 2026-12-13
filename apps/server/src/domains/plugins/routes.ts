import { createHash } from 'node:crypto';
import type { RequireSessionAccess } from '../../platform/http/admission.js';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { success, readJson } from '../../platform/http/response.js';
import { readMultipart } from '../../platform/http/multipart.js';
import { AppError, ERRORS } from '../../platform/errors.js';
import type { PluginUsecases } from './operations/index.js';
import { MAX_PLUGIN_ZIP, type PluginService } from './service.js';

export function createPluginRoutes(plugins: PluginService, usecases: PluginUsecases, access: {
  requireSession: RequireSessionAccess; catalogChanged?:()=>void;
}) {
  const routes = new Hono();
  const path = '/:publisher/:name';
  const toggle = z.object({ enabled: z.boolean() }).strict();
  const key = z.string().min(1).max(256);
  routes.get('/', (c) => success(c, { items: plugins.list() }));
  routes.get('/stage-components', c => {
    const packages = plugins.components();
    const identity = packages.map(p => [p.packageId, p.instance]);
    const etag = '"' + createHash('sha256').update(JSON.stringify(identity)).digest('hex') + '"';
    c.header('ETag', etag);
    c.header('Cache-Control', 'private, no-cache');
    return c.req.header('If-None-Match') === etag ? c.body(null, 304) : success(c, {plugins: packages});
  });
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
  const recordTarget = runQuery.extend({
    id: z.string().regex(/^[1-9][0-9]{0,18}$/).refine(id => id.length < 19 || id <= '9223372036854775807'),
    expectedRevision: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  });
  // encodeJson validates the original value, preserving every JSON property name.
  const data = z.unknown().nonoptional();
  const addRecord = runQuery.extend({ data });
  const updateRecord = recordTarget.extend({ data });
  async function runScope(c: Context, { sessionId, runId }: { sessionId: string; runId: string }) {
    await access.requireSession(sessionId, c.req.raw);
    c.req.raw.signal.throwIfAborted();
    return { pluginId: c.req.param('publisher') + '/' + c.req.param('name'), sessionId, runId };
  }
  routes.post(path + '/run-data/query', async c => {
    const input = runQuery.parse(await readJson(c));
    return success(c, usecases.queryRunData(await runScope(c, input)));
  });
  routes.post(path + '/run-data/add', async c => {
    const input = addRecord.parse(await readJson(c));
    return success(c, usecases.changeRunData(await runScope(c, input), { action: 'add', data: input.data }), 201);
  });
  routes.post(path + '/run-data/update', async c => {
    const input = updateRecord.parse(await readJson(c));
    const { id, expectedRevision, data } = input;
    return success(c, usecases.changeRunData(await runScope(c, input), { action: 'update', id, expectedRevision, data }));
  });
  routes.post(path + '/run-data/delete', async c => {
    const input = recordTarget.parse(await readJson(c));
    const { id, expectedRevision } = input;
    usecases.changeRunData(await runScope(c, input), { action: 'delete', id, expectedRevision });
    return success(c, {});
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
  routes.get(path + '/setting', c => {
    const items = plugins.setting(c.req.param('publisher') + '/' + c.req.param('name'));
    return success(c, {entry: items.length ? 'Setting' : null, items});
  });
  async function checkKvAccess(id: string, sessionId: string | undefined, request: Request) {
    if (sessionId === undefined) return; // The management settings surface is bound to its selected package.
    await access.requireSession(identifier.parse(sessionId), request);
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
  routes.delete(path + '/kv', async c => {
    const id = c.req.param('publisher') + '/' + c.req.param('name');
    await checkKvAccess(id, c.req.query('sessionId'), c.req.raw);
    plugins.deleteValue(id, key.parse(c.req.query('key')));
    return success(c, {});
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
