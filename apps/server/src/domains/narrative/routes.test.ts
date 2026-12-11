import { bindSessionAccess } from '../../app/session-access.js';
import { describe, expect, it, vi } from 'vitest';
import { Hono } from 'hono';
import { errorHandler } from '../../platform/http/response.js';
import { createNarrativeRoutes } from './routes.js';
import type { NarrativeUsecases } from './index.js';

function setup(allowed = true) {
  const stop = vi.fn((runId: string) => ({runId,stopping:true}));
  const routes = createNarrativeRoutes({stage: () => ({}), access: bindSessionAccess({exists:id=>id==='s'}, () => allowed),
    narrative:{stop} as unknown as NarrativeUsecases,shutdownSignal:new AbortController().signal});
  const app = new Hono().route('/sessions',routes).onError(errorHandler);
  const post = (path: string, body?: unknown) => app.request('/sessions/s/narrative/runs/'+path,
    {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
  return {post,stop};
}
describe('narrative mutation routes without a network listener', () => {
  it('stops the accessible run by ID', async () => {
    const {post,stop} = setup();
    expect((await post('round/stop')).status).toBe(200);
    expect(stop).toHaveBeenCalledExactlyOnceWith('s','round');
    expect((await setup(false).post('round/stop')).status).toBe(404);
    expect((await post('regenerate')).status).toBe(404);
  });
});
