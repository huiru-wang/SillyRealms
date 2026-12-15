import type {createImage} from './image.js';
import {imageSubmission} from './image-request.js';
import type {createTts} from './tts.js';
import {ttsSubmission} from './tts-request.js';
import { Hono } from 'hono';
import { submission } from './request.js';
import { assertAccepting, type RequireSessionAccess } from '../../platform/http/admission.js';
import { readJson, success } from '../../platform/http/response.js';
import type { RunAgent } from './agent.js';

export function createCapabilityRoutes(run: RunAgent, tts: ReturnType<typeof createTts>, image: ReturnType<typeof createImage>, access: RequireSessionAccess, shutdown: AbortSignal) {
  return new Hono().post('/agent', async c => {
    const {sessionId, binding, timeoutMs, trace, ...request} = submission.parse(await readJson(c));
    await access(sessionId, c.req.raw);
    assertAccepting(shutdown);
    const signal = AbortSignal.any([shutdown, c.req.raw.signal, AbortSignal.timeout(timeoutMs)]);
    return success(c, await run(sessionId, binding, request, signal, trace));
  }).post('/image', async c => {
    const {timeoutMs,...input} = imageSubmission.parse(await readJson(c));
    await access(input.sessionId,c.req.raw);
    assertAccepting(shutdown);
    const signal = AbortSignal.any([shutdown,c.req.raw.signal,AbortSignal.timeout(timeoutMs)]);
    return success(c,await image(input,signal));
  }).post('/tts', async c => {
    const {timeoutMs,...input} = ttsSubmission.parse(await readJson(c));
    await access(input.sessionId,c.req.raw);
    assertAccepting(shutdown);
    const signal = AbortSignal.any([shutdown,c.req.raw.signal,AbortSignal.timeout(timeoutMs)]);
    return success(c,await tts(input,signal));
  });
}
