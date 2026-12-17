import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { agentMaxTimeoutMs, agentDefaultTimeoutMs } from '@sillyrealms/sdk/agent-contract';
import { assertAccepting, type RequireSessionAccess } from '../../platform/http/admission.js';
import { encodeCursor } from '../../platform/http/pagination.js';
import { readJson, success } from '../../platform/http/response.js';
import { AppError, ERRORS } from '../../platform/errors.js';
import { stageBinding, id } from '../capabilities/index.js';
import type { SessionService } from '../sessions/index.js';
import type { ModelReader } from '../models/index.js';
import { runQuery } from './run-query.js';
import type { Runtime, Invocation, Observer } from './operations/runs.js';
import type { ThreadService } from './service.js';

const input = z
  .string()
  .max(100_000)
  .refine((text) => !!text.trim());
const common = {
  input,
  binding: stageBinding.optional(),
  modelConfigId: id.optional(),
  timeoutMs: z.number().int().positive().max(agentMaxTimeoutMs).optional(),
  options: z
    .strictObject({
      maxOutputTokens: z.number().int().positive().optional(),
      temperature: z.number().min(0).max(2).optional(),
      thinkingLevel: z.enum(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']).optional(),
    })
    .optional(),
};
const conversation = z.strictObject({ ...common, agentId: id.optional() });
const invocation = z.strictObject({
  ...common,
  sessionId: id.optional(),
  agentId: id,
  context: z
    .union([
      z.strictObject({ threadId: id, runId: id }),
      z.strictObject({
        messages: z.array(z.strictObject({ role: z.enum(['user', 'assistant']), content: input })),
      }),
    ])
    .optional(),
});
const key = z.strictObject({ sessionId: id.optional(), binding: stageBinding, key: z.string().min(1) });
const mutation = key.extend({ version: z.number().int().nonnegative().optional() });
const assignment = mutation.extend({ value: z.json() });

export function createRuntimeRoutes(
  runtime: Runtime,
  {
    threads,
    sessions,
    models,
  }: {
    threads: ThreadService;
    sessions: SessionService;
    models: ModelReader;
  },
  access: RequireSessionAccess,
  shutdown: AbortSignal,
  restricted: boolean,
) {
  const routes = new Hono();
  async function requireThread(threadId: string, raw: Request) {
    if (restricted || sessions.exists(threadId)) await access(threadId, raw);
    else if (!threads.exists(threadId)) throw new AppError('SESSION_NOT_FOUND');
    assertAccepting(shutdown);
  }
  async function locate(runId: string, raw: Request, requested?: string) {
    const run = threads.locate(runId);
    const owner = run.threadId;
    if (requested && owner && requested !== owner) throw new AppError('RUN_NOT_FOUND');
    if (owner) await requireThread(owner, raw);
    assertAccepting(shutdown);
    return run.scopeId;
  }
  function respond(c: Context, request: Invocation, temporary: boolean, threadId?: string) {
    const abort = new AbortController();
    const signal = AbortSignal.any([shutdown, c.req.raw.signal, abort.signal]);
    if (!c.req.header('Accept')?.includes('text/event-stream')) {
      return temporary
        ? runtime.execute(request, signal).then((result) => success(c, result))
        : runtime.start(request, threadId).then((receipt) => success(c, receipt, 202));
    }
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
            errorMessage: ERRORS[code].message,
            data: null,
            ...(reason instanceof AppError && 'usage' in reason ? { usage: reason.usage } : {}),
          });
          close();
        }
        const observe: Observer = (event, data) => {
          if (closed) return;
          if (event === 'accepted') runId = (data as { runId: string }).runId;
          if (event === 'storage.error') return error(new AppError('STORAGE_UNAVAILABLE'));
          if (runId && (event === 'run.completed' || event === 'run.stopped')) {
            const view = threads.getRun(threadId ?? '@run:' + runId, runId);
            return result({
              runId,
              status: view.status,
              usage: view.usage,
              stopReason: view.stopReason,
              text: [...view.messages].reverse().find((m) => m.role === 'assistant')?.content ?? '',
            });
          }
          send(event, data);
        };
        if (temporary) void runtime.execute(request, signal, observe).then(result, error);
        else void runtime.start(request, threadId, observe, signal).catch(error);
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

  routes.post('/threads/:id/runs', async (c) => {
    const threadId = c.req.param('id');
    const request = conversation.parse(await readJson(c));
    await requireThread(threadId, c.req.raw);
    return respond(c, request, false, threadId);
  });
  routes.get('/threads/:id/context', async (c) => {
    const threadId = c.req.param('id');
    await requireThread(threadId, c.req.raw);
    c.header('Cache-Control', 'no-store');
    return success(c, threads.getContext(threadId));
  });
  routes.get('/threads/:id/runs', async (c) => {
    const threadId = c.req.param('id');
    await requireThread(threadId, c.req.raw);
    const { nextSeq, ...page } = threads.listRuns(threadId, runQuery(threadId, c.req.query()));
    return success(c, {
      ...page,
      nextCursor: nextSeq === null ? null : encodeCursor('runs:' + threadId, { beforeSeq: nextSeq }),
    });
  });
  routes.get('/threads/:id/runs/:runId', async (c) => {
    const threadId = c.req.param('id');
    await requireThread(threadId, c.req.raw);
    return success(c, threads.getRun(threadId, c.req.param('runId')));
  });
  routes.get('/threads/:id/usage', async (c) => {
    const threadId = c.req.param('id');
    await requireThread(threadId, c.req.raw);
    const latest = threads.latestMain(threadId);
    const modelId = sessions.get(threadId)?.runtimeConfig.apiModelConfigId;
    const selected = modelId ? models.get(modelId) : null;
    const latestContext = latest
      ? {
          inputTokens: latest.inputTokens,
          cacheReadTokens: latest.cacheReadTokens,
          contextWindowTokens: latest.contextWindowTokens,
          maxContextTokens: latest.effectiveInputLimit,
          modelId: latest.modelId,
          contextComposition: latest.contextComposition,
          stale:
            !selected ||
            selected.modelId !== latest.modelId ||
            selected.providerId !== latest.provider ||
            latest.apiModelConfigId !== modelId,
        }
      : null;
    return success(c, {
      ...threads.recordedUsage(threadId),
      latestContext,
      budgetFailure: threads.budgetFailure(threadId),
    });
  });
  for (const path of ['/agent/execute', '/runs'] as const)
    routes.post(path, async (c) => {
      const request = invocation.parse(await readJson(c));
      if (request.sessionId) await access(request.sessionId, c.req.raw);
      const ref = request.context;
      if (ref && 'threadId' in ref) {
        if (request.sessionId && ref.threadId !== request.sessionId) throw new AppError('CONTEXT_UNAVAILABLE');
        await requireThread(ref.threadId, c.req.raw);
      }
      assertAccepting(shutdown);
      if (path === '/runs') return respond(c, request, false);
      return respond(c, { ...request, timeoutMs: request.timeoutMs ?? agentDefaultTimeoutMs }, true);
    });
  routes.get('/runs', async (c) => {
    const allowed = restricted ? ([] as string[]) : undefined;
    if (allowed)
      for (const id of sessions.listIds()) {
        try {
          await access(id, c.req.raw);
          allowed.push(id);
        } catch (error) {
          if (!(error instanceof AppError && error.code === 'SESSION_NOT_FOUND')) throw error;
        }
      }
    const { items, nextSeq } = threads.page(runQuery('all', c.req.query()), allowed);
    return success(c, {
      items,
      nextCursor: nextSeq === null ? null : encodeCursor('runs:all', { beforeSeq: nextSeq }),
      hasMore: nextSeq !== null,
    });
  });
  routes.get('/runs/:runId', async (c) => {
    const id = c.req.param('runId'),
      scope = await locate(id, c.req.raw, c.req.query('sessionId'));
    const run = threads.getRun(scope, id);
    return success(c, {
      ...run,
      runId: id,
      text: [...run.messages].reverse().find((m) => m.role === 'assistant')?.content ?? '',
    });
  });
  routes.post('/runs/:runId/stop', async (c) => {
    const id = c.req.param('runId'),
      scope = await locate(id, c.req.raw, c.req.query('sessionId'));
    return success(c, runtime.stop(scope, id));
  });
  for (const action of ['get', 'set', 'delete'] as const)
    routes.post('/runs/:runId/data/' + action, async (c) => {
      const runId = c.req.param('runId')!;
      const body = await readJson(c);
      const command = (action === 'get' ? key : action === 'set' ? assignment : mutation).parse(body);
      await locate(runId, c.req.raw, command.sessionId);
      const caller = runtime.caller(command.sessionId ?? threads.locate(runId).threadId ?? undefined, command.binding);
      const namespace = caller.kind + ':' + caller.ownerId;
      if (action === 'get') return success(c, threads.data(runId, namespace, command.key));
      return success(
        c,
        threads.changeData(
          runId,
          namespace,
          command.key,
          action === 'set' ? assignment.parse(body).value : undefined,
          'version' in command ? Number(command.version) : undefined,
        ),
      );
    });
  return routes;
}
