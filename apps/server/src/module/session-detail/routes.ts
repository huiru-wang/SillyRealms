import { AppError } from '../../platform/errors.js';
import { Hono } from 'hono';
import type { RequireSessionAccess } from '../../platform/http/admission.js';
import { success } from '../../platform/http/response.js';
import type { createSessionDetailQuery } from './index.js';

export function createSessionDetailRoutes(readDetail: ReturnType<typeof createSessionDetailQuery>, access: RequireSessionAccess) {
  const routes = new Hono();
  routes.get('/:id', async c => {
    const id = c.req.param('id');
    await access(id, c.req.raw);
    c.header('Cache-Control', 'no-store');
    const {origin, searchParams} = new URL(c.req.url);
    if (searchParams.size && (searchParams.size !== 1 || searchParams.get('include') !== 'stage')) {
      throw new AppError('INVALID_REQUEST');
    }
    return success(c, readDetail(id, searchParams.has('include') ? origin : undefined));
  });
  return routes;
}
