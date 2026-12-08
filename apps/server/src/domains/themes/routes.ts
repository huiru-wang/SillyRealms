import {Hono} from 'hono';
import {MAX_THEME_ZIP} from '@sillyrealms/sdk/theme-style';
import {AppError} from '../../platform/errors.js';
import {readMultipart} from '../../platform/http/multipart.js';
import {success} from '../../platform/http/response.js';
import type {createThemeFiles} from './service.js';
import type {createImportTheme} from './operations/import.js';

export function createThemeRoutes(themes: ReturnType<typeof createThemeFiles>, importTheme: ReturnType<typeof createImportTheme>) {
  const routes = new Hono();
  routes.get('/', (c) => {
    c.header('Cache-Control', 'no-store');
    return success(c, themes.list());
  });
  routes.post('/import', async (c) => {
    const form = await readMultipart(c.req.raw, MAX_THEME_ZIP + 8192);
    const file = form.get('file');
    if (!file || typeof file === 'string' || form.getAll('file').length !== 1)
      throw new AppError('INVALID_REQUEST', '请选择一个主题 ZIP 或配色 JSON 文件');
    const installed = await importTheme(file.name, new Uint8Array(await file.arrayBuffer()));
    return success(c, {...installed, items: themes.list().items});
  });
  routes.delete('/:id', c => success(c, themes.remove(c.req.param('id'))));
  return routes;
}
