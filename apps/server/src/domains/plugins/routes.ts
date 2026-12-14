import type { RequireSessionAccess } from '../../platform/http/admission.js';
import { createHash } from 'node:crypto';
import { Hono } from 'hono';
import { z } from 'zod';
import { success, readJson } from '../../platform/http/response.js';
import { readMultipart } from '../../platform/http/multipart.js';
import { AppError, ERRORS } from '../../platform/errors.js';
import type { PluginUsecases } from './operations/index.js';
import { MAX_PLUGIN_ZIP, type PluginService } from './service.js';

export function createPluginRoutes(plugins: PluginService, usecases: PluginUsecases, access: RequireSessionAccess, catalogChanged?: (presetIds?: string[]) => void) {
  const routes = new Hono();
  const path = '/:publisher/:name';
  const toggle = z.object({ enabled: z.boolean() }).strict();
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
    const form = await readMultipart(c.req.raw, MAX_PLUGIN_ZIP * 2 + 8192);
    const file = form.get('file');
    if (!file || typeof file === 'string' || form.getAll('file').length !== 1)
      throw new AppError('INVALID_REQUEST', '请选择一个插件 ZIP 文件');
    if (file.size > MAX_PLUGIN_ZIP) throw new AppError('PAYLOAD_TOO_LARGE');
    const tokens = form.getAll('confirmation');
    const selections = form.getAll('selectedPresetIds');
    if (tokens.length > 1 || tokens.length !== selections.length) throw new AppError('INVALID_REQUEST');
    let confirmation;
    if (tokens.length) {
      const token = z.string().regex(/^[0-9a-f]{64}$/).parse(tokens[0]);
      let selection: unknown;
      try { selection = JSON.parse(z.string().parse(selections[0])); }
      catch { throw new AppError('INVALID_REQUEST'); }
      confirmation = {token, selectedPresetIds: z.array(z.string().min(1)).parse(selection)};
    }
    const result = await usecases.install(new Uint8Array(await file.arrayBuffer()), confirmation);
    if (result.kind === 'confirmation') {
      const errorCode = 'PLUGIN_INSTALL_CONFIRMATION';
      return c.json({success:false, errorCode, errorMessage:ERRORS[errorCode].message, data:result.preview}, 409);
    }
    catalogChanged?.(result.importedPresetIds);
    return success(c, {item:result.item}, result.kind === 'installed' ? 201 : 200);
  });
  routes.post(path + '/retry', async (c) => {
    await plugins.retry(c.req.param('publisher') + '/' + c.req.param('name'));
    catalogChanged?.();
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
    catalogChanged?.();
    return success(c, {});
  });
  routes.get(path + '/setting', c => {
    const items = plugins.setting(c.req.param('publisher') + '/' + c.req.param('name'));
    return success(c, {entry: items.length ? 'Setting' : null, items});
  });
  for (const op of ['get', 'list', 'set', 'delete'] as const) {
    routes.post(path + '/data/' + op, async c => {
      const id = c.req.param('publisher') + '/' + c.req.param('name');
      const input = await readJson(c);
      const sessionId = c.req.query('sessionId');
      const instance = c.req.query('instance');
      if (sessionId !== undefined) {
        await access(sessionId, c.req.raw);
        if (plugins.requireStagePlugin(id).instance !== instance) throw new AppError('STAGE_PLUGIN_UNAVAILABLE');
      } else {
        if (instance !== undefined) throw new AppError('INVALID_REQUEST');
        plugins.requirePlugin(id);
      }
      c.req.raw.signal.throwIfAborted();
      return success(c, plugins[`${op}Data`](id, input));
    });
  }
  return routes;
}
