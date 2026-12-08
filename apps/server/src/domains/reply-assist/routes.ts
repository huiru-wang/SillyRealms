import { assertAccepting, type RequireSessionAccess } from '../../platform/http/admission.js';
import { Hono } from 'hono';
import { readJson, success } from '../../platform/http/response.js';
import type { createReplyAssist } from './index.js';

export function createReplyAssistRoutes({ access, shutdownSignal, replyAssist }:
  { access: RequireSessionAccess; shutdownSignal: AbortSignal; replyAssist: ReturnType<typeof createReplyAssist> }) {
  const routes = new Hono();
  routes.post('/:id/reply-assist', async c => {
    const id = c.req.param('id');
    await access(id, c.req.raw);
    const body = await readJson<Parameters<typeof replyAssist.submit>[1]>(c);
    assertAccepting(shutdownSignal);
    return success(c, await replyAssist.submit(id, body), 202);
  });
  routes.post('/:id/reply-assist/:requestId/stop', async c => {
    const id = c.req.param('id');
    await access(id, c.req.raw);
    return success(c, replyAssist.stop(id, c.req.param('requestId')));
  });
  return routes;
}
