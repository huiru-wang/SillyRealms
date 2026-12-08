import {Hono} from 'hono';
import {maxReadingStyleBytes} from '@sillyrealms/sdk/reading-style';
import {AppError} from '../../platform/errors.js';
import {readMultipart} from '../../platform/http/multipart.js';
import {success} from '../../platform/http/response.js';
import type {MarkdownStyles} from './service.js';

export function createMarkdownStyleRoutes(styles: MarkdownStyles) {
  const routes = new Hono();
  routes.get('/', c => success(c,styles.list()));
  routes.get('/:id', c => success(c,styles.read(c.req.param('id'))));
  routes.post('/import', async c => {
    const form = await readMultipart(c.req.raw,maxReadingStyleBytes + 8192);
    const file = form.get('file');
    if (!file || typeof file === 'string' || form.getAll('file').length !== 1)
      throw new AppError('INVALID_REQUEST','请选择一个 CSS 文件');
    return success(c,styles.import(file.name,new Uint8Array(await file.arrayBuffer())));
  });
  routes.delete('/:id', c => success(c, styles.remove(c.req.param('id'))));
  return routes;
}
