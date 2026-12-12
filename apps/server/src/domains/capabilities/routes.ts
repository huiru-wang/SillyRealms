import { Hono } from 'hono';
import { submission } from './request.js';
import { assertAccepting, type RequireSessionAccess } from '../../platform/http/admission.js';
import { readJson, success } from '../../platform/http/response.js';
import type { RunAgent } from './agent.js';

export function createAgentRoutes(run: RunAgent, access: RequireSessionAccess, shutdown: AbortSignal) {
  return new Hono().post('/agent', async c => {
    const {sessionId, binding, timeoutMs, trace, ...request} = submission.parse(await readJson(c));
    await access(sessionId, c.req.raw);
    assertAccepting(shutdown);
    const signal = AbortSignal.any([shutdown, c.req.raw.signal, AbortSignal.timeout(timeoutMs)]);
    return success(c, await run(sessionId, binding, request, signal, trace));
  });
}
