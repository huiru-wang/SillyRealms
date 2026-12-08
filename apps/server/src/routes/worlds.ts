import { createHash } from 'node:crypto';
import { Hono } from 'hono';
import { mediaType } from '../lib/media-type.js';
import { AppError, ERRORS } from '../errors.js';
import { decodeCursor, encodeCursor } from '../http/pagination.js';
import { numberQuery, readJson, success } from '../http/response.js';
import { readMultipart } from '../http/multipart.js';
import { requireSessionAccess, type SessionAccessCheck } from '../http/session-access.js';
import type { DeleteWorld } from '../usecases/worlds/delete-world.js';
import type { SessionService } from '../modules/sessions/service.js';
import { worldImportLimits, type World, type WorldCard, type WorldDownload, type WorldContentDownload, type WorldManagementPatch, type WorldService } from '../modules/worlds/service.js';
import { WorldImportConfirmation, type ManualWorldImport } from '../usecases/worlds/manual-world-import.js';
import { z } from 'zod';
import type { ExportWorld } from '../usecases/worlds/export-world.js';
import type { RuntimeCache } from '../infrastructure/cache/index.js';
import type { ApplyWorldVersionInput, WorldUpdates } from '../usecases/world-updates/index.js';

const token = z.string().regex(/^[a-f0-9]{64}$/);
const importDecision = z.union([
  z.object({ action: z.literal('copy'), token }).strict(),
  z.object({ action: z.literal('replace'), token, targetId: z.string().min(1) }).strict(),
]);

function downloadDisposition(filename: string): string {
  const fallback = /^[\x20-\x7e]+$/.test(filename) ? filename.replace(/["\\\\]/g, '_') : 'world.zip';
  const base = 'attachment; filename="' + fallback + '"';
  if (fallback === filename) return base;
  const encoded = encodeURIComponent(filename).replace(/['()*]/g, char => '%' + char.charCodeAt(0).toString(16).toUpperCase());
  return base + "; filename*=UTF-8''" + encoded;
}

async function fileResponse(file: WorldDownload, head: boolean, attachment = false): Promise<Response> {
  const type = mediaType(file.filename);
  const headers = new Headers({
    'Content-Type': type,
    'Content-Length': String(file.size),
    'X-Content-Type-Options': 'nosniff',
    'Access-Control-Allow-Origin': '*',
    // A package document opened directly must not become a privileged application page.
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
  });
  if (attachment) headers.set('Content-Disposition', downloadDisposition(file.filename));
  if (head) {
    await file.body.cancel();
    return new Response(null, { headers });
  }
  return new Response(file.body, { headers });
}

function worldDetail(world: World) {
  return {
    id: world.id, revision: world.revision, specVersion: world.specVersion, publication: world.publication, name: world.name,
    presentation: world.presentation, cover: world.cover, coverMosaicEnabled: world.coverMosaicEnabled, tags: world.tags, characters: world.characters,
    openings: world.openings, resources: world.resources, lorebook: world.lorebook, stateDefinition: world.stateDefinition,
    messageRender: world.messageRender, components: world.components, stageComponent: world.stageComponent, stageExtensions:world.stageExtensions,
    extensions: world.extensions, defaultPresetId: world.defaultPresetId, defaultReplyAssistPresetId: world.defaultReplyAssistPresetId,
    defaultApiModelConfigId: world.defaultApiModelConfigId, createdAt: world.createdAt, updatedAt: world.updatedAt,
  };
}

export function createWorldRoutes({ worlds, sessions, importWorld, exportWorld, deleteWorld, worldUpdates, cache, canAccessSession, shutdownSignal }: {
  worlds: WorldService; sessions: SessionService; importWorld: ManualWorldImport; exportWorld: ExportWorld;
  worldUpdates: WorldUpdates; cache: RuntimeCache;
  deleteWorld: DeleteWorld; canAccessSession?: SessionAccessCheck; shutdownSignal?: AbortSignal;
}): Hono {
  const routes = new Hono();
  async function detail(world: World) {
    const epoch = cache.captureWorldRead(world.id);
    const summaries = await worldUpdates.getSummaries([world]);
    cache.assertWorldRead(world.id, epoch);
    if (worlds.require(world.id).revision !== world.revision) throw new AppError('WORLD_REVISION_CONFLICT');
    return { ...worldDetail(world), contentKey: worlds.contentKey(world.id), ...summaries[world.id] };
  }
  async function contentResponse(
    worldId: string, path: string, file: WorldContentDownload,
    head: boolean, ifNoneMatch: string | undefined, attachment = false,
  ): Promise<Response> {
    let world: ReturnType<WorldService['requireFileIdentity']>;
    try {
      cache.assertWorldRead(worldId, file.readEpoch);
      world = worlds.requireFileIdentity(worldId);
      if (world.revision !== file.revision) throw new AppError('WORLD_REVISION_CONFLICT');
    } catch (error) {
      await file.body.cancel().catch(() => {});
      throw error;
    }
    const identity = JSON.stringify([world.id,
      world.version, world.revision, path, file.size]);
    const etag = '"' + createHash('sha256').update(identity).digest('hex') + '"';
    if (ifNoneMatch?.split(',').some(value => value.trim().replace(/^W\//, '') === etag || value.trim() === '*')) {
      await file.body.cancel();
      return new Response(null, { status: 304, headers: { ETag: etag, 'Cache-Control': 'no-cache', 'Access-Control-Allow-Origin': '*' } });
    }
    const response = await fileResponse(file, head, attachment);
    response.headers.set('ETag', etag);
    response.headers.set('Cache-Control', 'no-cache');
    return response;
  }
  routes.get('/', async c => {
    if (c.req.query('offset') !== undefined || c.req.query('tagId') !== undefined) throw new AppError('INVALID_REQUEST');
    const q = (c.req.query('q') ?? '').trim();
    const tags = [...new Set((c.req.queries('tag') ?? []).map(tag => tag.trim()).filter(Boolean))].sort();
    const scope = tags.length > 1
      ? JSON.stringify(['worlds', q, 'all', createHash('sha256').update(JSON.stringify(tags)).digest('hex')])
      : JSON.stringify(['worlds', q, tags[0] ?? '']);
    const cursor = c.req.query('cursor');
    let before: { createdAt: number; id: string } | undefined;
    if (cursor !== undefined) {
      const value = decodeCursor(cursor, scope);
      if (Object.keys(value).length !== 2 || !Number.isSafeInteger(value.createdAt) || Number(value.createdAt) < 0 || typeof value.id !== 'string' || !value.id) throw new AppError('INVALID_REQUEST');
      before = { createdAt: Number(value.createdAt), id: value.id };
    }
    const page = worlds.listPage({ q, tag: tags, before, limit: numberQuery(c, 'limit') ?? 24 });
    const counts = sessions.countByWorldIds(page.items.map(world => world.id));
    const summaries = await worldUpdates.getSummaries(page.items);
    const items = page.items.map(world => ({
      id: world.id, name: world.name, publication: world.publication, cover: world.cover,
      coverMosaicEnabled: world.coverMosaicEnabled, tags: world.tags, createdAt: world.createdAt, updatedAt: world.updatedAt,
      contentKey: worlds.contentKey(world.id), ...summaries[world.id], sessionCount: counts[world.id] ?? 0,
    }));
    const last = items.at(-1);
    return success(c, { items, hasMore: page.hasMore, nextCursor: page.hasMore && last ? encodeCursor(scope, { createdAt: last.createdAt, id: last.id }) : null });
  });
  routes.get('/tags', c => success(c, { items: worlds.listTags() }));
  const tagName = z.string().trim().min(1);
  routes.post('/tags/move', async c => {
    const { name, target, after } = z.object({ name: tagName, target: tagName, after: z.boolean() }).strict().parse(await readJson(c));
    worlds.moveTag(name, target, after);
    return success(c, { items: worlds.listTags() });
  });
  routes.post('/tags/delete', async c => {
    const { name } = z.object({ name: tagName }).strict().parse(await readJson(c));
    worlds.deleteTag(name);
    return success(c, { items: worlds.listTags() });
  });
  routes.post('/import', async c => {
    if (!c.req.header('content-type')?.toLowerCase().startsWith('multipart/form-data')) {
      throw new AppError('INVALID_REQUEST', '世界导入需要 multipart/form-data');
    }
    const body = await readMultipart(c.req.raw, worldImportLimits.zip + 1024 * 1024);
    const file = body.get('file');
    if (!(file instanceof File) || body.getAll('file').length !== 1) {
      throw new AppError('INVALID_REQUEST', '需要一个 file 文件字段');
    }
    const extension = file.name.split('.').at(-1)?.toLowerCase();
    if (extension !== 'json' && extension !== 'zip') throw new AppError('INVALID_WORLD_ORIGINAL_FORMAT');
    if (file.size > worldImportLimits[extension]) throw new AppError('PAYLOAD_TOO_LARGE');
    const fields = Object.fromEntries([...body.entries()].filter(([key]) => key !== 'file'));
    if (Object.keys(fields).some(key => body.getAll(key).length !== 1)) throw new AppError('INVALID_REQUEST');
    const decision = Object.keys(fields).length ? importDecision.safeParse(fields) : undefined;
    if (decision && !decision.success) throw new AppError('INVALID_REQUEST');
    try {
      const choice = decision?.data;
      const world = await importWorld({ format: extension, bytes: new Uint8Array(await file.arrayBuffer()) }, choice);
      return success(c, { item: await detail(world) }, choice?.action === 'replace' ? 200 : 201);
    } catch (error) {
      if (!(error instanceof WorldImportConfirmation)) throw error;
      return c.json({ success: false, errorCode: error.code, errorMessage: ERRORS[error.code].message, data: error.conflict }, 409);
    }
  });
  routes.get('/:id/export', async c => {
    const response = await fileResponse(await exportWorld(c.req.param('id'), c.req.raw.signal), c.req.method === 'HEAD', true);
    response.headers.set('Cache-Control', 'no-store');
    return response;
  });
  routes.get('/:id/original', async c =>
    contentResponse(c.req.param('id'), 'original', await worlds.openOriginal(c.req.param('id'), c.req.raw.signal),
      c.req.method === 'HEAD', c.req.header('if-none-match'), true));
  routes.get('/:id/resources/:path{.+}', async c =>
    contentResponse(c.req.param('id'), c.req.param('path'), await worlds.openPackageFile(c.req.param('id'), c.req.param('path'), c.req.raw.signal),
      c.req.method === 'HEAD', c.req.header('if-none-match')));
  routes.get('/:id/stage', c => {
    c.header('Cache-Control', 'no-cache');
    cache.assertWorldRead(c.req.param('id'));
    const world = worlds.require(c.req.param('id'));
    const characters = world.characters as unknown as WorldCard['data']['characters'];
    const state = world.stateDefinition as unknown as WorldCard['data']['state'];
    const roots = (scope: 'global' | 'session' | 'run') => state?.[scope]?.map(field => field.id) ?? [];
    const components = world.components as {id: string; path?: string}[] | null;
    return success(c, {item: {
      id: world.id, contentKey: worlds.contentKey(world.id), version: world.publication.release.version,
      specVersion: world.specVersion, components: components?.map(({id,path}) => ({id,path})) ?? null,
      stageComponent: world.stageComponent, stageExtensions: world.stageExtensions, messageRender: world.messageRender,
      info: {
        id: world.id, name: world.name, characters: characters.map(({id,name,avatar}) => ({id,name,avatar})),
        resources: (world.resources ?? []).map(({type,items}) => ({type,items:items.map(({id,asset}) => ({id,asset}))})),
        stateRoots: {global: roots('global'), session: roots('session'), run: roots('run')},
      },
    }});
  });
  routes.get('/:id/components', async c => {
    const id = c.req.param('id'), epoch = cache.captureWorldRead(id), revision = worlds.require(id).revision;
    const components = await worlds.getComponents(id);
    cache.assertWorldRead(id, epoch);
    if (worlds.require(id).revision !== revision) throw new AppError('WORLD_REVISION_CONFLICT');
    c.header('Cache-Control', 'no-cache');
    return success(c, components);
  });
  routes.get('/:id/versions', async c => {
    c.header('Cache-Control', 'no-store');
    return success(c, { item: await worldUpdates.getVersions(c.req.param('id')) });
  });
  routes.get('/:id/session-count', c => {
    const id = c.req.param('id');
    if (!worlds.exists(id)) throw new AppError('WORLD_NOT_FOUND');
    c.header('Cache-Control', 'no-store');
    return success(c, { sessionCount: sessions.countByWorldIds([id])[id] });
  });
  routes.post('/:id/versions/refresh', async c => {
    return success(c, { item: await worldUpdates.refresh(c.req.param('id')) });
  });
  routes.post('/:id/apply-version', async c => {
    const world = await worldUpdates.applyVersion(c.req.param('id'), await readJson<ApplyWorldVersionInput>(c));
    return success(c, { item: await detail(world) });
  });
  routes.get('/:id', async c => {
    c.header('Cache-Control', 'no-cache');
    return success(c, { item: await detail(worlds.require(c.req.param('id'))) });
  });
  routes.patch('/:id', async c => {
    const item = worlds.updateManagement(c.req.param('id'), await readJson<WorldManagementPatch>(c));
    if (!item) throw new AppError('WORLD_NOT_FOUND');
    return success(c, { item: await detail(item) });
  });
  routes.delete('/:id', async c => {
    const raw = c.req.query('deleteSessions');
    if (raw !== undefined && raw !== 'false' && raw !== 'true') {
      throw new AppError('INVALID_REQUEST', 'deleteSessions 必须为 true 或 false');
    }
    const id = c.req.param('id');
    const authorizeSession = canAccessSession
      ? (sessionId: string) => requireSessionAccess(sessions, sessionId, c.req.raw, canAccessSession, shutdownSignal)
      : undefined;
    const expectedSessionCount = numberQuery(c, 'expectedSessionCount');
    if (expectedSessionCount !== undefined && expectedSessionCount < 0) throw new AppError('INVALID_REQUEST');
    if (!await deleteWorld(id, { deleteSessions: raw === 'true', authorizeSession, expectedSessionCount })) throw new AppError('WORLD_NOT_FOUND');
    return success(c, { id });
  });
  return routes;
}
