import { assertAccepting, type RequireSessionAccess } from '../../platform/http/admission.js';
import { Hono } from 'hono';
import { AppError } from '../../platform/errors.js';
import type { EventHub } from '../../infrastructure/events/event-hub.js';
import { createSessionEventsResponse } from '../../infrastructure/events/session-events.js';
import { decodeCursor, encodeCursor } from '../../platform/http/pagination.js';
import { numberQuery, readJson, success } from '../../platform/http/response.js';
import type {
  ContextActivation, Session, SessionListOptions, SessionService, UpdateSessionInput,
} from './service.js';
import { runQuery } from './run-query.js';
import { sessionGroupPosition } from './service.js';
import type { World, WorldCard, WorldService } from '../worlds/index.js';
import type { CreateSession, CreateSessionInput } from './operations/create.js';

import { projectSession, projectSessions } from './projection.js';

function projectContextActivation(ids: ContextActivation, world: World) {
  // The worlds domain stores these validated author records using their portable keys.
  const characters = world.characters as unknown as WorldCard['data']['characters'];
  const lorebook = world.lorebook as unknown as WorldCard['data']['lorebook'];
  const entries = new Map(lorebook?.entries.map(entry => [entry.id, entry]));
  const roster = new Map(characters.map(character => [character.id, character]));
  return {
    lorebook: ids.lorebook.map(id => {
      const entry = entries.get(id);
      if (!entry) return { id };
      const rule = entry.load;
      const mode = rule?.mode ?? 'always';
      return { id, title: entry.title ?? null, condition: {
        mode, ...(mode === 'on_demand' && { description: rule?.description }), ...(entry.enabled === false && { enabled: false }),
        ...(mode === 'on_mention' && { keywords: rule?.keywords ?? [], keywordLogic: rule?.keyword_logic ?? 'any',
          excludeKeywords: rule?.exclude_keywords ?? [] }),
      } };
    }),
    characters: ids.characters.map(id => {
      const character = roster.get(id);
      return character ? { id, name: character.name, avatar: character.avatar ?? null } : { id };
    }),
  };
}

export type SessionRouteOptions = {
  events: EventHub;
  sessions: SessionService;
  worlds: Pick<WorldService, 'require' | 'namesByIds'>;
  createSession: CreateSession;
  access: RequireSessionAccess;
  filterByAccess: boolean;
  shutdownSignal: AbortSignal;
  streamShutdownSignal?: AbortSignal;
};

export function createSessionRoutes({ events, sessions, worlds, createSession, access, filterByAccess, shutdownSignal, streamShutdownSignal = shutdownSignal }: SessionRouteOptions) {
  const routes = new Hono();

  async function isVisible(id: string, request: Request) {
    try {
      await access(id, request);
      return true;
    } catch (error) {
      if (error instanceof AppError && error.code === 'SESSION_NOT_FOUND') return false;
      throw error;
    }
  }

  routes.get('/groups/worlds', async c => {
    c.header('Cache-Control', 'no-store');
    const params = new URL(c.req.url).searchParams;
    for (const name of params.keys()) {
      if ((name !== 'limit' && name !== 'cursor') || params.getAll(name).length !== 1) throw new AppError('INVALID_REQUEST');
    }
    const limit = numberQuery(c, 'limit') ?? 50;
    if (limit < 1 || limit > 200) throw new AppError('INVALID_REQUEST', 'limit 必须介于 1 与 200');
    const scope = 'session-world-groups';
    const cursor = c.req.query('cursor');
    const before = cursor === undefined ? undefined : sessionGroupPosition.parse(decodeCursor(cursor, scope));
    assertAccepting(shutdownSignal);
    let visibleIds: string[] | undefined;
    if (filterByAccess) {
      visibleIds = [];
      for (const id of sessions.listIds()) {
        if (await isVisible(id, c.req.raw)) visibleIds.push(id);
      }
    }
    const page = sessions.listWorldGroups({ limit, before }, visibleIds);
    const names = worlds.namesByIds(page.items.map(item => item.worldId));
    const items = page.items.map(group => {
      const worldName = names.get(group.worldId);
      if (worldName === undefined) throw new AppError('INTERNAL_ERROR');
      return { ...group, worldName };
    });
    const last = items.at(-1);
    const nextCursor = page.hasMore && last ? encodeCursor(scope, {
      lastSessionUpdatedAt: last.lastSessionUpdatedAt, worldId: last.worldId,
    }) : null;
    return success(c, { items, hasMore: page.hasMore, nextCursor });
  });

  routes.get('/', async c => {
    const worldId = c.req.query('worldId'), limit = numberQuery(c, 'limit') ?? 100;
    if (limit < 1 || limit > 1000) throw new AppError('INVALID_REQUEST', 'limit 必须介于 1 与 1000');
    const scope = 'sessions:' + (worldId ?? '');
    const cursor = c.req.query('cursor');
    let before = cursor === undefined ? undefined : decodeCursor(cursor, scope) as SessionListOptions['before'];
    const page = (items: Session[], hasMore: boolean) => {
      const last = items.at(-1);
      return success(c, {
        items: projectSessions(items, worlds), hasMore,
        nextCursor: hasMore && last ? encodeCursor(scope, { updatedAt: last.updatedAt, id: last.id }) : null,
      });
    };
    if (!filterByAccess) {
      const result = sessions.listPage({ worldId, limit, before });
      return page(result.items, result.hasMore);
    }
    const accessible: Session[] = [];
    // Look ahead to one accessible item, so hidden rows cannot truncate pages or consume the next visible item.
    while (accessible.length <= limit) {
      const result = sessions.listPage({ worldId, limit, before });
      for (const item of result.items) {
        if (await isVisible(item.id, c.req.raw)) accessible.push(item);
        if (accessible.length > limit) break;
      }
      if (accessible.length > limit || !result.hasMore) break;
      const last = result.items.at(-1)!;
      before = { updatedAt: last.updatedAt, id: last.id };
    }
    return page(accessible.slice(0, limit), accessible.length > limit);
  });

  routes.post('/', async c => {
    const input = await readJson<CreateSessionInput>(c);
    assertAccepting(shutdownSignal);
    const result = createSession(input);
    return success(c, { item: projectSession(result.item, worlds.require(result.item.worldId)), opening: result.opening }, 201);
  });

  routes.get('/:id', async c => {
    const id = c.req.param('id');
    await access(id, c.req.raw);
    const item = sessions.require(id);
    return success(c, { item: projectSession(item, worlds.require(item.worldId)) });
  });

  routes.patch('/:id', async c => {
    const id = c.req.param('id');
    await access(id, c.req.raw);
    const patch = await readJson<UpdateSessionInput>(c);
    assertAccepting(shutdownSignal);
    const previousModel = patch?.runtimeConfig?.apiModelConfigId !== undefined
      ? sessions.require(id).runtimeConfig.apiModelConfigId : undefined;
    const updated = sessions.update(id, patch);
    const item = projectSession(updated, worlds.require(updated.worldId));
    if (patch.runtimeConfig?.thinkingLevel !== undefined || patch.title !== undefined || patch.runtimeConfig?.narrativePresetId !== undefined ||
        (previousModel !== undefined && previousModel !== updated.runtimeConfig.apiModelConfigId)) {
      events.publish(id, { event: 'session.configuration.updated', data: { sessionId: id } });
    }
    return success(c, { item });
  });

  routes.delete('/:id', async c => {
    const id = c.req.param('id');
    await access(id, c.req.raw);
    if (!sessions.delete(id)) throw new AppError('SESSION_NOT_FOUND');
    return success(c, { id });
  });

  routes.get('/:id/runs', async c => {
    const sessionId = c.req.param('id');
    await access(sessionId, c.req.raw);
    const scope = 'runs:' + sessionId;
    const { nextSeq, ...page } = sessions.listRuns(sessionId, runQuery(sessionId, c.req.query()));
    return success(c, { ...page, nextCursor: nextSeq === null ? null : encodeCursor(scope, { beforeSeq: nextSeq }) });
  });
  routes.get('/:id/runs/:runId', async c => {
    const sessionId = c.req.param('id');
    await access(sessionId, c.req.raw);
    return success(c, sessions.getRun(sessionId, c.req.param('runId')));
  });
  routes.get('/:id/usage', async c => {
    const sessionId = c.req.param('id');
    await access(sessionId, c.req.raw);
    return success(c, sessions.recordedUsage(sessionId));
  });

  routes.get('/:id/context-activation', async c => {
    const sessionId = c.req.param('id');
    await access(sessionId, c.req.raw);
    const { worldId, ids } = sessions.getContextActivation(sessionId);
    c.header('Cache-Control', 'no-store');
    return success(c, { sessionId, contextActivation: ids && projectContextActivation(ids, worlds.require(worldId)) });
  });

  routes.get('/:id/events', async c => {
    const id = c.req.param('id');
    await access(id, c.req.raw);
    // Hono dispatches HEAD through GET; creating a stream here would leave a discarded subscription.
    if (c.req.raw.method === 'HEAD') return new Response(null, {
      headers: {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache, no-transform',
        'x-accel-buffering': 'no',
      },
    });
    return createSessionEventsResponse(events, id, c.req.raw.signal, streamShutdownSignal);
  });
  return routes;
}
