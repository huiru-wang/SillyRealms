import { bindSessionAccess } from '../../app/session-access.js';
import { describe, expect, it, vi } from 'vitest';
import { Hono } from 'hono';
import { errorHandler } from '../../platform/http/response.js';
import { createNarrativeRoutes } from './routes.js';
import type { NarrativeUsecases } from './index.js';

const receipt = {runId:'round',userEntryId:'user',assistantEntryId:'new-ai',
  userMessage:{id:'user',role:'user',status:'complete',content:'Go',timestamp:1},tipEntryId:'user',deletedMessageIds:['old-ai']};
function setup(allowed = true) {
  const regenerate = vi.fn(() => receipt), stop = vi.fn((runId: string) => ({runId,stopping:true}));
  const routes = createNarrativeRoutes({stage: () => ({}), access: bindSessionAccess({exists:id=>id==='s'}, () => allowed),
    narrative:{regenerate,stop} as unknown as NarrativeUsecases,shutdownSignal:new AbortController().signal});
  const app = new Hono().route('/sessions',routes).onError(errorHandler);
  const post = (path: string, body?: unknown) => app.request('/sessions/s/narrative/runs/'+path,
    {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
  return {post,regenerate,stop};
}
describe('narrative mutation routes without a network listener', () => {
  it('binds regeneration to the authorized session and returns the committed receipt', async () => {
    const {post,regenerate} = setup();
    const response = await post('regenerate');
    expect(response.status).toBe(202);
    expect((await response.json()).data).toEqual(receipt);
    expect(regenerate).toHaveBeenCalledWith('s');
    expect((await post('regenerate', {})).status).toBe(202);
    for (const body of [{sessionId:'other'}, {runId:'round',expectedAssistantEntryId:'old-ai',expectedTipEntryId:'old-ai'}]) {
      expect((await post('regenerate',body)).status).toBe(400);
    }
    expect(regenerate).toHaveBeenCalledTimes(2);
  });
  it('checks access before regeneration and never passes a foreign session to the usecase', async () => {
    const {post,regenerate} = setup(false);
    expect((await post('regenerate')).status).toBe(404);
    expect(regenerate).not.toHaveBeenCalled();
  });
  it('requires the exact execution identity in the stop body', async () => {
    const {post,stop} = setup();
    expect((await post('round/stop',{})).status).toBe(400);
    expect((await post('round/stop',{assistantEntryId:'new-ai',sessionId:'other'})).status).toBe(400);
    expect((await post('round/stop',{assistantEntryId:'new-ai'})).status).toBe(200);
    expect(stop).toHaveBeenCalledExactlyOnceWith('s','round','new-ai');
  });
});
