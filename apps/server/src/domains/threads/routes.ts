import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { agentMaxTimeoutMs, agentDefaultTimeoutMs } from '@sillyrealms/sdk/agent-contract';
import { assertAccepting, type RequireSessionAccess } from '../../platform/http/admission.js';
import { encodeCursor, decodeCursor } from '../../platform/http/pagination.js';
import { readJson, success } from '../../platform/http/response.js';
import { AppError, ERRORS } from '../../platform/errors.js';
import { stageBinding, id } from '../../shared/stage-binding.js';
import type { EventHub } from '../../infrastructure/events/event-hub.js';
import type { ThreadRef } from './types.js';
import { identifier } from './schema.js';
import { runQuery } from './run-query.js';
import type { Runtime, Observer } from './operations/runs.js';
import type { ThreadService } from './service.js';

const input = z
  .string()
  .max(100_000)
  .refine((text) => !!text.trim());
const modelRequest = {
  modelConfigId: id.optional(),
  timeoutMs: z.number().int().positive().max(agentMaxTimeoutMs).default(agentDefaultTimeoutMs),
  options: z
    .strictObject({
      maxOutputTokens: z.number().int().positive().optional(),
      temperature: z.number().min(0).max(2).optional(),
      thinkingLevel: z.enum(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']).optional(),
    })
    .optional(),
};
const common = { ...modelRequest, binding: stageBinding.optional() };
const conversation = z.strictObject({ ...common, input, agentId: id.optional() });
const invocation = z.strictObject({
  ...common,
  input,
  sessionId: id.optional(),
  threadId: identifier.optional(),
  agentId: id,
});
const completion = z.strictObject({
  ...modelRequest,
  sessionId: id.optional(),
  messages: z
    .array(
      z.strictObject({
        role: z.enum(['system', 'assistant', 'user']),
        content: z.string(),
      }),
    )
    .min(1),
});
const key = z.strictObject({ binding: stageBinding, key: identifier });
const mutation = key.extend({ version: z.number().int().nonnegative().optional() });
const assignment = mutation.extend({ value: z.json() });
const listQuery = z.strictObject({
  limit: z
    .string()
    .regex(/^[1-9][0-9]*$/)
    .transform(Number)
    .pipe(z.number().max(100))
    .optional(),
  cursor: z.string().optional(),
});
const listPosition = z.strictObject({ id: identifier, createdAt: z.number().int().nonnegative() });

function targetOf(c: Context): ThreadRef {
  const segment = identifier.parse(c.req.param('threadId'));
  const threadId = segment.startsWith('~') ? segment.slice(1) : segment;
  if (segment.startsWith('~') && !(threadId === '.' || threadId === '..' || threadId.startsWith('~')))
    throw new AppError('INVALID_REQUEST');
  return { sessionId: identifier.parse(c.req.param('sessionId')), threadId };
}

export function createRuntimeRoutes(
  runtime: Runtime,
  { threads }: { threads: ThreadService },
  access: RequireSessionAccess,
  shutdown: AbortSignal,
  events: EventHub,
) {
  const routes = new Hono();
  const root = '/sessions/:sessionId/threads';
  const path = root + '/:threadId';
  type Request =
    | { kind: 'run'; request: z.infer<typeof conversation>; target: ThreadRef }
    | { kind: 'execute'; request: z.infer<typeof invocation> }
    | { kind: 'complete'; request: z.infer<typeof completion> };

  function respond(c: Context, call: Request) {
    const abort = new AbortController();
    const signal = AbortSignal.any([shutdown, c.req.raw.signal, abort.signal]);
    const invoke = (observe?: Observer) => {
      if (call.kind === 'run') return runtime.start(call.request, call.target, observe, signal);
      if (call.kind === 'execute') return runtime.execute(call.request, signal, observe);
      return runtime.complete(call.request, signal, observe);
    };
    if (!c.req.header('Accept')?.includes('text/event-stream'))
      return invoke().then((data) => success(c, data, call.kind === 'run' ? 202 : 200));
    const encoder = new TextEncoder();
    let closed = false;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        let runId: string | undefined;
        function send(event: string, data: unknown) {
          if (!closed)
            controller.enqueue(encoder.encode('event: ' + event + '\ndata: ' + JSON.stringify(data) + '\n\n'));
        }
        function close() {
          if (closed) return;
          closed = true;
          controller.close();
        }
        function result(data: unknown) {
          send('result', { success: true, errorCode: null, errorMessage: '', data });
          close();
        }
        function error(reason: unknown) {
          const code = reason instanceof AppError ? reason.code : 'INTERNAL_ERROR';
          send('error', {
            success: false,
            errorCode: code,
            errorMessage:
              ERRORS[code].message +
              (reason instanceof AppError && reason.detail && ERRORS[code].status < 500 ? '：' + reason.detail : ''),
            data: null,
            ...(reason instanceof AppError && 'usage' in reason ? { usage: reason.usage } : {}),
          });
          close();
        }
        const observe: Observer = (event, data) => {
          if (closed) return;
          if (event === 'accepted') runId = (data as { runId: string }).runId;
          if (event === 'storage.error') return error(new AppError('STORAGE_UNAVAILABLE'));
          if (call.kind === 'run' && runId && (event === 'run.completed' || event === 'run.stopped')) {
            const view = threads.getRun(call.target, runId);
            return result({
              runId,
              threadId: call.target.threadId,
              status: view.status,
              usage: view.usage,
              stopReason: view.stopReason,
              text: [...view.messages].reverse().find((m) => m.role === 'assistant')?.content ?? '',
            });
          }
          send(event, data);
        };
        void invoke(observe).then((data) => {
          if (call.kind !== 'run') result(data);
        }, error);
      },
      cancel() {
        closed = true;
        abort.abort();
      },
    });
    return new Response(body, {
      headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' },
    });
  }

  routes.use(root + '/*', async (c, next) => {
    await access(identifier.parse(c.req.param('sessionId')), c.req.raw);
    assertAccepting(shutdown);
    await next();
  });

  routes.post(root, async (c) => {
    const sessionId = c.req.param('sessionId');
    const { id: threadId } = z.strictObject({ id: identifier }).parse(await readJson(c));
    assertAccepting(shutdown);
    const item = threads.create({ sessionId, threadId });
    events.publish(sessionId, { event: 'thread.created', data: { sessionId, threadId } });
    return success(c, item, 201);
  });
  routes.get(root, (c) => {
    const sessionId = c.req.param('sessionId');
    const { limit = 20, cursor } = listQuery.parse(c.req.query());
    const scope = 'threads:' + sessionId;
    const { items, next } = threads.list(
      sessionId,
      limit,
      cursor === undefined ? undefined : listPosition.parse(decodeCursor(cursor, scope)),
    );
    return success(c, { items, nextCursor: next ? encodeCursor(scope, next) : null });
  });
  routes.get(path, (c) => success(c, threads.require(targetOf(c))));
  routes.delete(path, (c) => {
    const target = targetOf(c);
    const deleted = threads.delete(target);
    events.publish(target.sessionId, { event: 'thread.deleted', data: target });
    return success(c, deleted);
  });
  routes.post(path + '/runs', async (c) => {
    const target = targetOf(c);
    const request = conversation.parse(await readJson(c));
    assertAccepting(shutdown);
    threads.assertAvailable(target);
    return respond(c, { kind: 'run', target, request });
  });
  routes.get(path + '/runs', (c) => {
    const target = targetOf(c);
    const scope = JSON.stringify([target.sessionId, target.threadId]);
    const { nextSeq, ...page } = threads.listRuns(target, runQuery(scope, c.req.query()));
    return success(c, {
      ...page,
      nextCursor: nextSeq === null ? null : encodeCursor('runs:' + scope, { beforeSeq: nextSeq }),
    });
  });
  routes.get(path + '/runs/:runId', (c) => success(c, threads.getRun(targetOf(c), c.req.param('runId')!)));
  routes.post(path + '/runs/:runId/stop', async (c) => {
    if (c.req.raw.body) z.strictObject({}).parse(await readJson(c));
    const target = targetOf(c),
      runId = c.req.param('runId')!;
    threads.requireRun(target, runId);
    return success(c, runtime.stop(target, runId));
  });
  routes.get(path + '/usage', (c) => {
    const target = targetOf(c);
    const usage = threads.recordedUsage(target);
    const diagnostics = threads.diagnostics(target);
    const latestContext = diagnostics
      ? {
          inputTokens: diagnostics.inputTokens,
          maxContextTokens: diagnostics.maxContextTokens,
          maxOutputTokens: diagnostics.maxOutputTokens,
        }
      : null;
    return success(c, { ...usage, latestContext, budgetFailure: diagnostics?.budgetFailure ?? undefined });
  });
  routes.post('/agent/execute', async (c) => {
    const request = invocation.parse(await readJson(c));
    if (request.sessionId) await access(request.sessionId, c.req.raw);
    if (request.threadId) {
      if (!request.sessionId) throw new AppError('INVALID_REQUEST');
      threads.assertAvailable({ sessionId: request.sessionId, threadId: request.threadId });
    }
    assertAccepting(shutdown);
    return respond(c, { kind: 'execute', request });
  });
  routes.post('/agent/complete', async (c) => {
    const request = completion.parse(await readJson(c));
    if (request.sessionId) await access(request.sessionId, c.req.raw);
    assertAccepting(shutdown);
    return respond(c, { kind: 'complete', request });
  });
  for (const action of ['get', 'set', 'delete'] as const)
    routes.post(path + '/runs/:runId/data/' + action, async (c) => {
      const target = targetOf(c);
      const runId = c.req.param('runId')!;
      const body = await readJson(c);
      const command =
        action === 'set'
          ? assignment.parse(body)
          : action === 'get'
            ? { ...key.parse(body), version: undefined, value: undefined }
            : { ...mutation.parse(body), value: undefined };
      assertAccepting(shutdown);
      const data = threads.runData(target, runId);
      const caller = runtime.caller(target.sessionId, command.binding);
      const namespace = caller.kind + ':' + caller.ownerId;
      if (action === 'get') return success(c, data.get(namespace, command.key));
      return success(c, data.change(namespace, command.key, command.value, command.version));
    });
  return routes;
}
