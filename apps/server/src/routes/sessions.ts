import { Hono } from 'hono';
import { AppError } from '../errors.js';
import type { EventHub } from '../infrastructure/events/event-hub.js';
import { createSessionEventsResponse } from '../infrastructure/events/session-events.js';
import { decodeCursor, encodeCursor } from '../http/pagination.js';
import { numberQuery, readJson, success } from '../http/response.js';
import { assertAccepting, requireSessionAccess, type SessionAccessCheck } from '../http/session-access.js';
import type {
  ContextActivation, Session, SessionListOptions, SessionService, UpdateSessionInput,
} from '../modules/sessions/service.js';
import { sessionGroupPosition } from '../modules/sessions/service.js';
import type { World, WorldCard, WorldService } from '../modules/worlds/service.js';
import type { CreateSession, CreateSessionInput } from '../usecases/create-session.js';

export type SessionSummary = Pick<Session, 'id' | 'worldId' | 'runtimeConfig' | 'title' | 'updatedAt'>
  & { worldName: string; cover: string | null };
export type SessionView = SessionSummary & Pick<Session, 'userCharacterId' | 'tipEntryId' | 'createdAt'>
  & { capabilities: ReturnType<SessionService['capabilitiesFor']> };

function projectSessions(items: readonly Session[], worlds: WorldService): SessionSummary[] {
  const cache = new Map<string, Pick<SessionSummary, 'worldName' | 'cover'>>();
  return items.map(item => {
    let world = cache.get(item.worldId);
    if (!world) {
      const current = worlds.require(item.worldId);
      world = { worldName: current.name, cover: current.cover };
      cache.set(item.worldId, world);
    }
    return {
      id: item.id, worldId: item.worldId, runtimeConfig: item.runtimeConfig,
      title: item.title, updatedAt: item.updatedAt, ...world,
    };
  });
}

function projectSession(item: Session, worlds: WorldService, sessions: SessionService): SessionView {
  return {
    ...projectSessions([item], worlds)[0]!, capabilities: sessions.capabilitiesFor(item),
    userCharacterId: item.userCharacterId, tipEntryId: item.tipEntryId, createdAt: item.createdAt,
  };
}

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
        mode, ...(entry.enabled === false && { enabled: false }),
        ...(mode === 'on_mention' && { keywords: rule?.keywords ?? [], keywordLogic: rule?.keyword_logic ?? 'any',
          excludeKeywords: rule?.exclude_keywords ?? [] }),
        ...(rule?.when !== undefined && { when: rule.when }),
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
  worlds: WorldService;
  createSession: CreateSession;
  canAccessSession?: SessionAccessCheck;
  shutdownSignal: AbortSignal;
  streamShutdownSignal?: AbortSignal;
};

export function createSessionRoutes({ events, sessions, worlds, createSession, canAccessSession, shutdownSignal, streamShutdownSignal = shutdownSignal }: SessionRouteOptions) {
  const routes = new Hono();
  const access = (sessionId: string, request: Request) =>
    requireSessionAccess(sessions, sessionId, request, canAccessSession, shutdownSignal);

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
    if (canAccessSession) {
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
    if (!canAccessSession) {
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
    return success(c, { item: projectSession(result.item, worlds, sessions), opening: result.opening }, 201);
  });

  routes.get('/:id', async c => {
    const id = c.req.param('id');
    await access(id, c.req.raw);
    return success(c, { item: projectSession(sessions.require(id), worlds, sessions) });
  });

  routes.patch('/:id', async c => {
    const id = c.req.param('id');
    await access(id, c.req.raw);
    const patch = await readJson<UpdateSessionInput>(c);
    assertAccepting(shutdownSignal);
    const item = projectSession(sessions.update(id, patch), worlds, sessions);
    if (patch.title !== undefined || patch.runtimeConfig?.narrativePresetId !== undefined) {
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

  routes.get('/:id/entries/:entryId/character-sprites', async c => {
    const id = c.req.param('id'), messageId = c.req.param('entryId');
    await access(id, c.req.raw);
    return success(c, { sessionId: id, messageId, result: sessions.getMessageCharacterSprites(id, messageId) });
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
