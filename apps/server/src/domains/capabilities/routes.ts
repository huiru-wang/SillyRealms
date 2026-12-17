import type {createImage} from './image.js';
import {imageSubmission} from './image-request.js';
import type {createTts} from './tts.js';
import {ttsSubmission} from './tts-request.js';
import { Hono } from 'hono';
import { assertAccepting, type RequireSessionAccess } from '../../platform/http/admission.js';
import { readJson, success } from '../../platform/http/response.js';

export function createCapabilityRoutes(tts: ReturnType<typeof createTts>, image: ReturnType<typeof createImage>, access: RequireSessionAccess, shutdown: AbortSignal) {
  return new Hono().post('/image', async c => {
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
