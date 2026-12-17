import { AppError } from '../../platform/errors.js';
import { Hono } from 'hono';
import { z } from 'zod';
import type { RequireSessionAccess } from '../../platform/http/admission.js';
import { success, readJson } from '../../platform/http/response.js';
import { decodeCursor, encodeCursor } from '../../platform/http/pagination.js';
import type { AgentCatalog } from './service.js';
import type { createPresetOperations } from './operations/presets.js';

// Escape path normalization for reserved dot segments and literal escape prefixes.
function itemId(segment: string) {
  if (!segment.startsWith('~')) return segment;
  const value = segment.slice(1);
  if (value !== '.' && value !== '..' && !value.startsWith('~')) throw new AppError('INVALID_REQUEST');
  return value;
}
const revision = z.number().int().positive();
const document = z.record(z.string(), z.unknown());
const create = z.strictObject({ definition: document });
const update = create.extend({
  expectedRevision: revision,
  expectedReferenceCount: z.number().int().nonnegative().optional(),
});
const preview = create.extend({ sessionId: z.string().min(1), input: z.string().max(100000) });
const query = z.strictObject({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.string().optional(),
  id: z.string().min(1).optional(),
});
const position = z.strictObject({ updatedAt: z.number().int().safe(), id: z.string().min(1) });
export function createPresetRoutes(
  agents: AgentCatalog,
  ops: ReturnType<typeof createPresetOperations>,
  access: RequireSessionAccess,
  extensions: () => unknown,
  render: (definition: unknown, sessionId: string, input: string, signal: AbortSignal) => Promise<unknown>,
) {
  const routes = new Hono();
  for (const path of ['/', '/options']) {
    routes.get(path, (c) => {
      const { id, limit, cursor } = query.parse(c.req.query());
      const scope = JSON.stringify(['presets', path, id]);
      const before = cursor === undefined ? undefined : position.parse(decodeCursor(cursor, scope));
      const rows = agents.summaries(id, limit + 1, before);
      const items = rows.slice(0, limit);
      const hasMore = rows.length > limit;
      const last = items.at(-1);
      return success(c, {
        items,
        hasMore,
        nextCursor: hasMore && last ? encodeCursor(scope, { updatedAt: last.updatedAt, id: last.id }) : null,
      });
    });
  }
  routes.get('/extensions', (c) => success(c, extensions()));
  routes.post('/preview', async (c) => {
    const { definition, sessionId, input } = preview.parse(await readJson(c));
    await access(sessionId, c.req.raw);
    return success(c, await render(definition, sessionId, input, c.req.raw.signal));
  });
  routes.get('/items/:id', (c) => success(c, ops.detail(itemId(c.req.param('id')))));
  routes.post('/', async (c) => success(c, ops.create(create.parse(await readJson(c)).definition), 201));
  routes.post('/items/:id/copy', async (c) =>
    success(c, ops.copy(itemId(c.req.param('id')), create.partial().parse(await readJson(c)).definition), 201),
  );
  routes.put('/items/:id', async (c) =>
    success(c, ops.update(itemId(c.req.param('id')), update.parse(await readJson(c)))),
  );
  routes.delete('/items/:id', async (c) =>
    success(
      c,
      ops.delete(
        itemId(c.req.param('id')),
        z.strictObject({ expectedRevision: revision }).parse(await readJson(c)).expectedRevision,
      ),
    ),
  );
  return routes;
}
