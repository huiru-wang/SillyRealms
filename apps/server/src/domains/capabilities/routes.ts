import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { AppError } from '../../platform/errors.js';
import { readJson } from '../../platform/http/response.js';
import { speechInput, speechOption, type SpeechInput, type SpeechOption } from '../../infrastructure/model/speech.js';
import type { createTts } from './index.js';

type Tts = ReturnType<typeof createTts>;
const limit = bodyLimit({maxSize: 15 * 1024 * 1024, onError: () => {throw new AppError('PAYLOAD_TOO_LARGE');}});
const request = z.strictObject({modelConfigId: z.string().min(1), input: speechInput, option: speechOption.optional()});
export function createCapabilityRoutes(tts: Tts, shutdown: AbortSignal, session: {
  access: (id: string, req: Request) => Promise<void>;
  binding: (id: string) => {modelConfigId: string; voiceId?: string; extensions?: SpeechOption['extensions']};
}) {
  const routes = new Hono();
  routes.post('/capabilities/tts/synthesize', limit, async c => {
    const {modelConfigId, input, option} = request.parse(await readJson(c));
    return synthesize(c, modelConfigId, input, option);
  });
  const sessionRequest = request.omit({modelConfigId: true});
  routes.post('/sessions/:id/capabilities/tts/synthesize', limit, async c => {
    const id = c.req.param('id');
    await session.access(id, c.req.raw);
    const {input, option} = sessionRequest.parse(await readJson(c));
    const {modelConfigId, voiceId, extensions} = session.binding(id);
    return synthesize(c, modelConfigId, input, {
      ...(voiceId && {voiceId}), ...option,
      ...(extensions && {extensions: {...extensions, ...option?.extensions}}),
    });
  });
  return routes;

  async function synthesize(c: Context, modelConfigId: string, input: SpeechInput, option?: SpeechOption) {
    const stopped = new AbortController();
    const signal = AbortSignal.any([stopped.signal, c.req.raw.signal, shutdown]);
    const result = await tts.synthesize(modelConfigId, input, {...option, signal});
    const headers = new Headers({'Content-Type': result.format.mimeType, 'Cache-Control': 'no-store, no-transform',
      'X-Accel-Buffering': 'no', 'X-SR-Source-Mode': result.sourceMode, 'X-SR-Audio-Format': result.format.format});
    if (result.format.sampleRateHz) headers.set('X-SR-Sample-Rate', String(result.format.sampleRateHz));
    if (result.format.channels) headers.set('X-SR-Channels', String(result.format.channels));
    if (result.mode === 'sync') return new Response(result.audio, {headers});
    const iterator = result.audio[Symbol.asyncIterator]();
    const first = await iterator.next();
    const body = new ReadableStream<Uint8Array>({
      start(controller) { if (!first.done) controller.enqueue(first.value); else controller.close(); },
      async pull(controller) {
        const next = await iterator.next();
        if (next.done) controller.close();
        else controller.enqueue(next.value);
      },
      async cancel() { stopped.abort(); await iterator.return?.(); },
    }, {highWaterMark: 0});
    return new Response(body, {headers});
  }
}
