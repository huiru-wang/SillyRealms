import { Hono } from 'hono';
import { success } from '../../platform/http/response.js';
import type { createAssetService } from './service.js';
import { ASSET_WRITE_LIMIT, parseAssetRequestPath } from '@sillyrealms/sdk/assets';
import type { WorldService } from '../../domains/worlds/index.js';
import { AppError } from '../../platform/errors.js';
import { cachedFileResponse, fileResponse } from '../../platform/http/file-response.js';
import type { pluginMediaReader } from '../../domains/plugins/index.js';

export function createAssetRoutes(worlds: WorldService, readPlugin: ReturnType<typeof pluginMediaReader>, assets: ReturnType<typeof createAssetService>) {
  const routes = new Hono();
  function target(url: string) {
    try { return parseAssetRequestPath(new URL(url).pathname); }
    catch { throw new AppError('INVALID_REQUEST', '资源路径无效'); }
  }
  routes.post('/*', async c => {
    const asset = target(c.req.url);
    const world = asset.type === 'worlds';
    if (world && !asset.path.startsWith('assets/')) throw new AppError('INVALID_WORLD_PACKAGE_PATH');
    if (c.req.header('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/octet-stream')
      throw new AppError('UNSUPPORTED_MEDIA_TYPE', '资源写入需要 application/octet-stream');
    if (Number(c.req.header('content-length')) > ASSET_WRITE_LIMIT) throw new AppError('PAYLOAD_TOO_LARGE');
    const result = await assets.publish({kind:world ? 'world' : 'plugin', id:asset.id},
      world ? asset.path.slice('assets/'.length) : asset.path, c.req.raw.body ?? new Uint8Array(), c.req.raw.signal);
    return success(c, result.assetPath, result.created ? 201 : 200);
  });
  routes.get('/*', async c => {
    const asset = target(c.req.url);
    const head = c.req.method === 'HEAD';
    const range = c.req.header('range');
    try {
      let response: Response;
      if (asset.type === 'worlds') {
        const file = await worlds.openPackageFile(asset.id, asset.path, c.req.raw.signal, range);
        response = await cachedFileResponse(file, () => worlds.downloadIdentity(asset.id, asset.path, file), head, c.req.header('if-none-match'));
      } else {
        const file = await readPlugin(asset.id, asset.path, c.req.raw.signal, range);
        response = await fileResponse(file, head);
        response.headers.set('Cache-Control', 'private, no-store');
      }
      response.headers.set('Accept-Ranges', 'bytes');
      return response;
    } catch (error) {
      const code = error instanceof Error && 'code' in error ? error.code : undefined;
      if (code === 'WORLD_NOT_FOUND' || code === 'WORLD_PACKAGE_FILE_NOT_FOUND' ||
          code === 'NOT_FOUND' || code === 'ENOENT' || code === 'ENOTDIR' || code === 'ELOOP') {
        return new Response(null, {status:404,headers:{'Access-Control-Allow-Origin':'*','Cache-Control':'no-store'}});
      }
      throw error;
    }
  });
  return routes;
}
