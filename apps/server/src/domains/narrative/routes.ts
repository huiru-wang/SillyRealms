import { Hono } from 'hono';
import { z } from 'zod';
import { assertAccepting, type RequireSessionAccess } from '../../platform/http/admission.js';
import { readJson, success } from '../../platform/http/response.js';
import type { Narrative } from './index.js';

const submission = z.object({ input: z.object({ text: z.string().max(100_000).refine(text => Boolean(text.trim())) }).strict() }).strict();

export function createNarrativeRoutes(narrative: Pick<Narrative, 'submit' | 'stop'>, access: RequireSessionAccess, shutdown: AbortSignal) {
  const routes = new Hono();
  routes.post('/:id/narrative/runs', async c => {
    const id = c.req.param('id');
    await access(id, c.req.raw);
    const { input } = submission.parse(await readJson(c));
    assertAccepting(shutdown);
    return success(c, await narrative.submit(id, input.text), 202);
  });
  routes.post('/:id/narrative/runs/:runId/stop', async c => {
    const id = c.req.param('id');
    await access(id, c.req.raw);
    assertAccepting(shutdown);
    return success(c, narrative.stop(id, c.req.param('runId')));
  });
  return routes;
}
