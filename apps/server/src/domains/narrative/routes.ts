import { assertAccepting, type RequireSessionAccess } from '../../platform/http/admission.js';
import { narrativeQuery } from './narrative-query.js';
import { Hono } from 'hono';
import { encodeCursor } from '../../platform/http/pagination.js';
import { AppError } from '../../platform/errors.js';
import { readJson, success } from '../../platform/http/response.js';
import type { NarrativeUsecases, SubmitInput } from './index.js';

export type NarrativeRouteOptions = {
  stage: (sessionId: string, origin: string) => object;
  narrative: NarrativeUsecases;
  access: RequireSessionAccess;
  shutdownSignal: AbortSignal;
};

export function createNarrativeRoutes({ narrative, stage, access, shutdownSignal }: NarrativeRouteOptions) {
  const routes = new Hono();
  routes.get('/:sessionId/narrative/stage', async c => {
    const id = c.req.param('sessionId');
    await access(id, c.req.raw);
    c.header('Cache-Control', 'no-store');
    return success(c, stage(id, new URL(c.req.url).origin));
  });
  routes.post('/:sessionId/narrative/runs', async c => {
    const sessionId = c.req.param('sessionId');
    await access(sessionId, c.req.raw);
    const body = await readJson<Omit<SubmitInput, 'sessionId'>>(c);
    assertAccepting(shutdownSignal);
    if (Object.hasOwn(body, 'sessionId')) throw new AppError('INVALID_REQUEST');
    return success(c, narrative.submit({ ...body, sessionId }), 202);
  });
  routes.post('/:sessionId/narrative/runs/regenerate', async c => {
    const sessionId = c.req.param('sessionId');
    await access(sessionId, c.req.raw);
    if (await c.req.text()) {
      const body = await readJson<object>(c);
      if (Object.keys(body).length) throw new AppError('INVALID_REQUEST');
    }
    assertAccepting(shutdownSignal);
    return success(c, narrative.regenerate(sessionId), 202);
  });
  routes.post('/:sessionId/narrative/runs/:runId/stop', async c => {
    const sessionId = c.req.param('sessionId');
    await access(sessionId, c.req.raw);
    const body = await readJson<{ assistantEntryId: string }>(c);
    assertAccepting(shutdownSignal);
    if (Object.keys(body).length !== 1 || typeof body.assistantEntryId !== 'string') throw new AppError('INVALID_REQUEST');
    return success(c, narrative.stop(sessionId, c.req.param('runId'), body.assistantEntryId));
  });
  routes.get('/:sessionId/narrative/runs', async c => {
    const sessionId = c.req.param('sessionId');
    await access(sessionId, c.req.raw);
    const scope = 'runs:' + sessionId;
    const { nextPageKey, ...page } = narrative.list(sessionId, narrativeQuery(sessionId, c.req.query()));
    return success(c, { ...page, nextCursor: nextPageKey === null ? null : encodeCursor(scope, { beforePageKey: nextPageKey }) });
  });
  routes.get('/:sessionId/narrative/runs/:runId', async c => {
    const sessionId = c.req.param('sessionId');
    await access(sessionId, c.req.raw);
    return success(c, narrative.get(sessionId, c.req.param('runId')));
  });
  routes.get('/:sessionId/narrative/usage', async c => {
    const sessionId = c.req.param('sessionId');
    await access(sessionId, c.req.raw);
    return success(c, narrative.usage(sessionId));
  });
  return routes;
}
