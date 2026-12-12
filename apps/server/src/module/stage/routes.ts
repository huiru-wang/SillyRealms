import { Hono } from 'hono';
import type { RequireSessionAccess } from '../../platform/http/admission.js';
import { success } from '../../platform/http/response.js';
import type { createStageQuery } from './index.js';

export function createStageRoutes(readStage: ReturnType<typeof createStageQuery>, access: RequireSessionAccess) {
  const routes = new Hono();
  routes.get('/:id/stage', async c => {
    const id = c.req.param('id');
    await access(id, c.req.raw);
    c.header('Cache-Control', 'no-store');
    return success(c, readStage(id, new URL(c.req.url).origin));
  });
  return routes;
}
