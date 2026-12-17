import { mountAssetRoutes } from '../../app/mount.js';
import { seedMessage } from '../../testing/run-fixtures.js';
import { worldPublication } from '../../testing/fixtures.js';
import { Hono } from 'hono';
import { mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openDatabase } from '../../infrastructure/database/connection.js';
import { bindTransaction } from '../../infrastructure/database/transaction.js';
import { bindSessionAccess, type SessionAccessCheck } from '../../app/session-access.js';
import { EventHub } from '../../infrastructure/events/event-hub.js';
import { createWorldUpdates } from './updates/index.js';
import { createDeleteWorld } from './operations/delete-world.js';
import type { Page } from '../../platform/http/pagination.js';
import { errorHandler, type SuccessResponse } from '../../platform/http/response.js';
import { createServices } from '../../app/services.js';
import { narrativeAgent } from '../../testing/fixtures.js';
import {projectStage} from './projection.js';
import { createWorldRoutes } from './routes.js';
import { createSessionUsecase } from '../sessions/index.js';
import { createImportWorld } from './operations/import-world.js';
import { createManualWorldImport, type WorldImportConfirmation } from './operations/manual-world-import.js';
import { createExportWorld } from './operations/export-world.js';
import { unzipBytes, worldCardFixture, zipBytes } from '../../testing/world-archive.js';

vi.mock('./service.js', async importOriginal => {
  const actual = await importOriginal<typeof import('./service.js')>();
  // Exercise request and file limits with small fixtures.
  return { ...actual, worldImportLimits: { json: 1024, zip: 8192 } };
});

vi.mock('node:fs/promises', async importOriginal => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return { ...actual, rm: vi.fn(actual.rm) };
});

type WorldDetail = import('./service.js').WorldDetail;
type WorldListItem = import('./service.js').WorldSummary & { sessionCount: number };
let db: DatabaseSync;
let root: string;
let services: ReturnType<typeof createServices>;
let app: Hono;
const base = '/api/v1/worlds';
const content = () => ({ id: 'world-one', name: '雾港', specVersion: '0.8', publication: worldPublication(), characters: [{ id: 'traveler', name: 'Traveler', user_selectable: true }], openings: [{ id: 'start', name: 'Start', content: 'Begin' }] });

it('projects the world view and rendering settings without transmitting the author card', async () => {
  const world = services.worlds.create({...content(), characters:[{id:'traveler',name:'Traveler',user_selectable:true,prompt:'private'}],
    stateDefinition:{session:[{id:'weather',type:'string',description:'private state',value:'sunny'}]}, ui: { components:[{id:'Stage',path:'sr-asset://components/Stage.tsx'}] },
    resources:[{type:'sprite',items:[{id:'traveler:default',asset:'sr-asset://assets/default.png',prompt:'private'}]}],
  });
  const response = await app.request(base + '/' + world.id + '/stage');
  expect(response.status).toBe(404);
  const item = projectStage(world,services.worlds.contentKey(world.id));
  expect(item.info).toEqual({id:world.id,name:world.name,characters:[{id:'traveler',name:'Traveler'}],
    resources:[{type:'sprite',items:[{id:'traveler:default',asset:'sr-asset://assets/default.png'}]}]});
  expect(item.ui).toEqual(world.ui);
  expect(Object.keys(item).sort()).toEqual(['contentKey','id','info','specVersion','ui','version']);
  for (const field of ['openings','lorebook','publication','stateDefinition','presentation']) expect(item).not.toHaveProperty(field);
});

beforeEach(async () => {
  db = openDatabase(':memory:');
  root = await mkdtemp(join(tmpdir(), 'sr-v2-world-routes-'));
  services = createServices(db, root);
  services.settings.ensure({ defaultApiModelConfigId: null });
  app = new Hono().onError(errorHandler);
  mountAssetRoutes(app, services);
  app.route(base, worldRoutes());
});
afterEach(async () => {
  vi.restoreAllMocks();
  db.close();
  await rm(root, { recursive: true, force: true });
  vi.clearAllMocks();
});

function worldRoutes(canAccessSession?: SessionAccessCheck, importWorld = createManualWorldImport({ ...services, events: new EventHub(), cancelUpdates: () => {} })) {
  return createWorldRoutes({
    worlds: services.worlds, sessions: services.sessions, access: canAccessSession && bindSessionAccess(services.sessions, canAccessSession),
    deleteWorld: createDeleteWorld({ worlds: services.worlds, sessions: services.sessions, transaction: bindTransaction(db) }),
    importWorld, cache: services.cache, worldUpdates: createWorldUpdates({ ...services, events: new EventHub() }),
    exportWorld: createExportWorld({ worlds: services.worlds }),
  });
}
function sessionWithEntry(worldId: string, id: string, config: ReturnType<typeof configuration>) {
  const session = services.sessions.create({ runtimeConfig: { agentId: config.agentId, apiModelConfigId: config.apiModelConfigId }, id, worldId, userCharacterId: 'traveler' });
  const entry = seedMessage(services, id, {
    id: id + '-entry', runId: id + '-run', type: 'message', role: 'assistant', payload: { message: { role: 'assistant', content: 'Opening', timestamp: 1 } },
  }, db);
  return { session, entry };
}
function jsonRequest(path: string, method: string, body: unknown) {
  return app.request(base + path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(method === 'PATCH' ? { expectedRevision: 1, ...(body as object) } : body) });
}
async function data<T>(response: Response, status = 200): Promise<T> {
  expect(response.status).toBe(status);
  const body = await response.json() as SuccessResponse<T>;
  expect(body).toMatchObject({ success: true, errorCode: null, errorMessage: '' });
  return body.data;
}
async function failure(response: Response, code: string, status: number) {
  expect(response.status).toBe(status);
  expect(await response.json()).toEqual({ success: false, errorCode: code, errorMessage: expect.any(String), data: null });
}
function configuration() {
  const agent = narrativeAgent();
    services.agents.register(agent);
  const model = services.models.create({ name: 'model', providerId: 'test', modelId: 'test', credentialRef: 'test' });
  return { agentId: agent.id, apiModelConfigId: model.id };
}
async function resources(worldId: string) {
  await services.worlds.saveOriginal(worldId, 'json', Buffer.from('original-' + worldId));
  const paths = services.worlds.paths(worldId);
  await mkdir(paths.package, { recursive: true });
  await writeFile(join(paths.package, 'resource.txt'), 'package-' + worldId);
  return paths;
}

describe('world routes', () => {
  it('serves sprite declarations in world detail without a separate catalog endpoint', async () => {
    const sprite = { type: 'sprite', items: [{ id: 'default', asset: 'sr-asset://assets/traveler.webp', prompt: '平静' }] };
    const world = services.worlds.create({ ...content(), resources: [sprite] });
    const url = base + '/' + world.id;
    expect(await data(await app.request(url))).toMatchObject({ item: { resources: [sprite] } });
    expect((await app.request(url + '/character-sprites')).status).toBe(404);
  });

  it('serves undeclared file bytes and the original independently of a stale resource catalogue', async () => {
    const file = 'assets/unlisted.png';
    const bytes = await zipBytes([{ name: 'world.json', data: JSON.stringify(worldCardFixture()) }, { name: file, data: 'image bytes' }]);
    const world = await createImportWorld(services)({ format: 'zip', bytes });
    const url = base + '/' + world.id;
    db.prepare('UPDATE worlds SET resources_json = ? WHERE id = ?').run(JSON.stringify([{ type: 'background', id: 'legacy', asset: 'sr-asset://' + file, prompt: 'Old' }]), world.id);
    await failure(await app.request(url), 'INVALID_WORLD_CARD', 422);
    await failure(await app.request(url + '/export'), 'INVALID_WORLD_CARD', 422);
    const response = await app.request('/api/v1/assets/worlds/' + world.id + '/' + file);
    expect(await response.text()).toBe('image bytes');
    expect((await app.request('/api/v1/assets/worlds/' + world.id + '/' + file, { headers: { 'if-none-match': response.headers.get('etag')! } })).status).toBe(304);
    expect(Buffer.from(await (await app.request(url + '/original')).arrayBuffer())).toEqual(bytes);
  });

  it('reads, updates and deletes management details without exposing state', async () => {
    const item = services.worlds.create({ ...content(), state: { coins: 1 }, tags: [' 城市 ', '城市'] });
    expect((await data<{ item: WorldDetail }>(await app.request(base + '/' + item.id))).item.tags).toEqual(['城市']);
    services.worlds.setState(item.id, { coins: 9 });
    const updated = await data<{ item: WorldDetail }>(await jsonRequest('/' + item.id, 'PATCH', { name: '新雾港' }));
    expect(updated.item.name).toBe('新雾港');
    expect(updated.item).not.toHaveProperty('state');
    expect(services.worlds.require(item.id).state).toEqual({ coins: 9 });
    const tagged = await data<{ item: WorldDetail }>(await jsonRequest('/' + item.id, 'PATCH', { expectedRevision: 2, tags: ['港口', ' 城市 ', '港口'] }));
    expect(tagged.item.tags).toEqual(['港口', '城市']);
    expect(await data(await app.request(base + '/tags'))).toEqual({ items: [{ name: '城市', worldCount: 1 }, { name: '港口', worldCount: 1 }] });
    await failure(await jsonRequest('/' + item.id, 'PATCH', { name: 'stale' }), 'WORLD_REVISION_CONFLICT', 409);
    expect(await data(await app.request(base + '/' + item.id, { method: 'DELETE' }))).toEqual({ id: item.id });
    await failure(await app.request(base + '/' + item.id), 'WORLD_NOT_FOUND', 404);
    await failure(await app.request(base + '/' + item.id, { method: 'DELETE' }), 'WORLD_NOT_FOUND', 404);
    await failure(await jsonRequest('/' + item.id, 'PATCH', { name: 'missing' }), 'WORLD_NOT_FOUND', 404);
  });

  it('returns filtered summary cursor pages and batched session counts', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(1000);
    const first = services.worlds.create({ ...content(), id: 'world-c', tags: ['城市'], cover: 'sr-asset://assets/cover.png', extensions: { cover_mosaic_enabled: true } });
    const second = services.worlds.create({ ...content(), id: 'world-a', tags: ['城市'] });
    services.worlds.create({ ...content(), id: 'world-b', tags: ['荒野'] });
    const config = configuration();
    for (const id of ['session-one', 'session-two']) services.sessions.create({ runtimeConfig: { agentId: config.agentId, apiModelConfigId: config.apiModelConfigId }, id, worldId: first.id, userCharacterId: 'traveler' });
    const url = base + '?tag=' + encodeURIComponent('城市') + '&q=' + encodeURIComponent('雾') + '&limit=1';
    const firstPage = await data<Page<WorldListItem>>(await app.request(url));
    expect(firstPage.items).toEqual([{ id: first.id, name: first.name, contentKey: expect.any(String), publication: worldPublication(), currentVersion: '1.0.0', latestVersion: null, updateStatus: 'no_source', cover: first.cover, coverMosaicEnabled: true, tags: ['城市'], sessionCount: 2, createdAt: 1000, updatedAt: 1000 }]);
    expect(firstPage.hasMore).toBe(true);
    const lastPage = await data<Page<WorldListItem>>(await app.request(url + '&cursor=' + firstPage.nextCursor));
    expect(lastPage).toEqual({ items: [{ id: second.id, name: second.name, contentKey: expect.any(String), publication: worldPublication(), currentVersion: '1.0.0', latestVersion: null, updateStatus: 'no_source', cover: null, coverMosaicEnabled: false, tags: ['城市'], sessionCount: 0, createdAt: 1000, updatedAt: 1000 }], hasMore: false, nextCursor: null });
    expect(await data(await app.request(base + '?tag=absent'))).toEqual({ items: [], hasMore: false, nextCursor: null });
    await failure(await app.request(base + '?tag=other&cursor=' + firstPage.nextCursor), 'INVALID_REQUEST', 400);
    await failure(await app.request(base + '?cursor=invalid'), 'INVALID_REQUEST', 400);
    await failure(await app.request(base + '?tagId=old'), 'INVALID_REQUEST', 400);
    expect(await data(await app.request(base + '/tags'))).toEqual({ items: [{ name: '城市', worldCount: 2 }, { name: '荒野', worldCount: 1 }] });
  });

  it('intersects all tags before pagination and binds cursors to the distinct selection', async () => {
    for (const [id, tags] of [['one',['b','a']], ['two',['a','b']], ['three',['b']], ['four',['a']]] as const)
      services.worlds.create({ ...content(), id, tags:[...tags] });
    const first = await data<Page<WorldListItem>>(await app.request(base+'?tag=a&tag=b&limit=1'));
    expect(first.hasMore).toBe(true);
    const second = await data<Page<WorldListItem>>(await app.request(base+'?tag=b&tag=a&tag=b&limit=1&cursor='+first.nextCursor));
    expect(second.hasMore).toBe(false);
    expect([...first.items,...second.items].map(item=>item.id).sort()).toEqual(['one','two']);
    await failure(await app.request(base+'?tag=a&cursor='+first.nextCursor),'INVALID_REQUEST',400);
    expect((await data<Page<WorldListItem>>(await app.request(base))).items).toHaveLength(4);
  });

  it('renames a shared tag in place and preserves its visible position and every world binding', async () => {
    services.worlds.create({...content(),id:'one',tags:['b','a']});
    services.worlds.create({...content(),id:'two',tags:['a','c']});
    const rename = (name:string,newName:string) => jsonRequest('/tags/rename','POST',{name,newName});
    await failure(await rename('a','   '),'INVALID_REQUEST',400);
    await failure(await rename('a','b'),'RESOURCE_CONFLICT',409);
    const lock=services.cache.acquireWorldUpdate('two');
    await failure(await rename('a','z'),'WORLD_UPDATE_IN_PROGRESS',409);
    services.cache.releaseWorldUpdate(lock);
    expect(services.worlds.require('one')).toMatchObject({revision:1,tags:['b','a']});
    const result=await data<{items:{name:string;worldCount:number}[]}>(await rename('a','  z '));
    expect(result.items).toEqual([{name:'z',worldCount:2},{name:'b',worldCount:1},{name:'c',worldCount:1}]);
    expect(services.worlds.require('one')).toMatchObject({revision:2,tags:['b','z']});
    expect(services.worlds.require('two')).toMatchObject({revision:2,tags:['z','c']});
    expect((await data<Page<WorldListItem>>(await app.request(base+'?tag=z'))).items).toHaveLength(2);
    expect((await data<Page<WorldListItem>>(await app.request(base+'?tag=a'))).items).toHaveLength(0);
    await failure(await rename('a','other'),'REFERENCE_CONFLICT',409);
    await data(await rename('z','z'));
    expect(services.worlds.require('one').revision).toBe(2);
  });

  it('saves relative tag moves and atomically removes a tag from every affected world', async () => {
    for (const [id,tags] of [['one',['b','a']],['two',['c','b']],['three',['a']]] as const)
      services.worlds.create({...content(),id,tags:[...tags]});
    const names = async () => (await data<{items:{name:string}[]}>(await app.request(base+'/tags'))).items.map(tag=>tag.name);
    for(let i=0;i<2;i++)await data(await jsonRequest('/tags/move','POST',{name:'c',target:'a',after:false}));
    expect(await names()).toEqual(['c','a','b']);
    expect(services.worlds.require('two')).toMatchObject({revision:1,tags:['c','b']});
    await data(await jsonRequest('/tags/move','POST',{name:'c',target:'a',after:true}));
    expect(await names()).toEqual(['a','c','b']);
    const lock=services.cache.acquireWorldUpdate('two');
    await failure(await jsonRequest('/tags/delete','POST',{name:'b'}),'WORLD_UPDATE_IN_PROGRESS',409);
    services.cache.releaseWorldUpdate(lock);
    expect(services.worlds.require('one')).toMatchObject({revision:1,tags:['b','a']});
    for(let i=0;i<2;i++)await data(await jsonRequest('/tags/delete','POST',{name:'b'}));
    expect(await names()).toEqual(['a','c']);
    expect(services.worlds.require('one')).toMatchObject({revision:2,tags:['a']});
    expect(services.worlds.require('two')).toMatchObject({revision:2,tags:['c']});
    expect(services.worlds.require('three')).toMatchObject({revision:1,tags:['a']});
    await failure(await jsonRequest('/one','PATCH',{tags:['a','b'],expectedRevision:1}),'WORLD_REVISION_CONFLICT',409);
  });

  it('exposes and updates only the typed cover flag while preserving foreign extension data', async () => {
    const extensions = { author: { release: 'v1', notes: ['keep'] }, custom: 2 };
    const world = services.worlds.create({ ...content(), extensions });
    const initial = await data<{ item: WorldDetail }>(await app.request(base + '/' + world.id));
    expect(initial.item.coverMosaicEnabled).toBe(false);
    const enabled = await data<{ item: WorldDetail }>(await jsonRequest('/' + world.id, 'PATCH', { coverMosaicEnabled: true }));
    expect(enabled.item).toMatchObject({ coverMosaicEnabled: true, revision: 2, extensions: { ...extensions, cover_mosaic_enabled: true } });
    const page = await data<Page<WorldListItem>>(await app.request(base));
    expect(page.items[0]).toMatchObject({ id: world.id, coverMosaicEnabled: true });
    expect(page.items[0]).not.toHaveProperty('extensions');
    await failure(await jsonRequest('/' + world.id, 'PATCH', { coverMosaicEnabled: false }), 'WORLD_REVISION_CONFLICT', 409);
    const disabled = await data<{ item: WorldDetail }>(await jsonRequest('/' + world.id, 'PATCH', { coverMosaicEnabled: false, expectedRevision: 2 }));
    expect(disabled.item).toMatchObject({ coverMosaicEnabled: false, revision: 3, extensions: { ...extensions, cover_mosaic_enabled: false } });
    for (const body of [
      { coverMosaicEnabled: 'false' }, { coverMosaicEnabled: 1 }, { coverMosaicEnabled: null },
      { extensions: { cover_mosaic_enabled: true } }, { cover_mosaic_enabled: true },
    ]) {
      await failure(await jsonRequest('/' + world.id, 'PATCH', { expectedRevision: 3, ...body }), 'INVALID_REQUEST', 400);
    }
    expect(services.worlds.require(world.id)).toMatchObject({ revision: 3, extensions: disabled.item.extensions, coverMosaicEnabled: false });
  });

  it('projects component and Markdown presentations without runtime state', async () => {
    configuration();
    const presentation = { type: 'component' as const, component: 'intro' };
    const definition = worldCardFixture().data.state;
    const world = services.worlds.create({
      ...content(), presentation,
      characters: [{ ...content().characters[0], prompt: 'Only model facts',
        presentation: { type: 'markdown', text: 'Public role introduction' } }],
      openings: [{ ...content().openings[0], presentation }],
      stateDefinition: definition, state: { coins: 7 },

      ui: { components: [{ id: 'intro', path: 'sr-asset://components/intro.tsx' }], stage_main: 'intro' },
      extensions: { custom_key: 1 },
    });
    const response = await data<{ item: WorldDetail }>(await app.request(base + '/' + world.id));
    expect(response).toMatchObject({ item: {
      id: world.id, specVersion: '0.8', publication: worldPublication(), revision: 1,
      presentation, stateDefinition: definition, ui: world.ui,
      characters: [{ ...content().characters[0], prompt: 'Only model facts', presentation: { type: 'markdown', text: 'Public role introduction' } }],
      openings: [{ ...content().openings[0], presentation }], extensions: { custom_key: 1 },
    } });
    expect(response.item).not.toHaveProperty('defaultApiModelConfigId');
    expect(response.item).not.toHaveProperty('state');
    expect(response.item).not.toHaveProperty('data');
    expect(response.item).not.toHaveProperty('description');
    expect(response.item.characters[0]).not.toHaveProperty('content');
    expect(response.item.openings[0]).not.toHaveProperty('component');
    expect(response).not.toHaveProperty('warnings');
    services.worlds.update(world.id, { presentation: { type: 'markdown', text: 'A public introduction' } });
    const plain = await data<{ item: WorldDetail }>(await app.request(base + '/' + world.id));
    expect(plain.item.presentation).toEqual({ type: 'markdown', text: 'A public introduction' });
    expect(plain.item).not.toHaveProperty('description');
    await failure(await jsonRequest('/' + world.id, 'PATCH', { expectedRevision: 2, defaultAgentId: null }),'INVALID_REQUEST',400);
    const cleared=plain;
    expect(cleared.item).not.toHaveProperty('defaultAgentId');
    expect(cleared.item).not.toHaveProperty('defaultApiModelConfigId');
  });


  it('reports invalid management input and references without partial writes', async () => {
    const world = services.worlds.create({ ...content(), tags: ['keep'] });
    await failure(await jsonRequest('/' + world.id, 'PATCH', { defaultAgentId: 'missing' }), 'INVALID_REQUEST', 400);
    await failure(await jsonRequest('/' + world.id, 'PATCH', { tags: ['lost'], defaultApiModelConfigId: null }), 'INVALID_REQUEST', 400);
    for (const body of [{}, { state: {} }, { wrong: [] }, { tags: ['lost'], extra: [] }, { tags: null }, { tags: 'lost' }, { description: {} }]) {
      await failure(await jsonRequest('/' + world.id, 'PATCH', body), 'INVALID_REQUEST', 400);
      expect(services.worlds.get(world.id)?.tags).toEqual(['keep']);
    }
    await failure(await app.request(base + '?limit=abc'), 'INVALID_REQUEST', 400);
    await failure(await app.request(base + '?limit=0'), 'INVALID_WORLD_PAGINATION', 400);
    await failure(await app.request(base + '/%2e%2e%2foutside', { method: 'DELETE' }), 'INVALID_WORLD_ID', 400);
  });

  it('deletes a worlds source and package without affecting another world', async () => {
    const world = services.worlds.create(content());
    const other = services.worlds.create({ ...content(), id: 'world-two' });
    const paths = await resources(world.id);
    const otherPaths = await resources(other.id);
    expect(await data(await app.request(base + '/' + world.id, { method: 'DELETE' }))).toEqual({ id: world.id });
    expect(services.worlds.get(world.id)).toBeNull();
    await expect(readdir(paths.root)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await readFile(join(otherPaths.source, 'original.json'), 'utf8')).toBe('original-world-two');
    expect(await readFile(join(otherPaths.package, 'resource.txt'), 'utf8')).toBe('package-world-two');
  });

  it('requires explicit confirmation and preserves sessions, messages and files before it', async () => {
    const world = services.worlds.create({ ...content(), tags: ['bound'] });
    const paths = await resources(world.id);
    const { session, entry } = sessionWithEntry(world.id, 'linked', configuration());
    const response = await app.request(base + '/' + world.id, { method: 'DELETE' });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      success: false, errorCode: 'WORLD_HAS_SESSIONS', data: null,
      errorMessage: expect.stringContaining('1 个会话'),
    });
    await failure(await app.request(base + '/' + world.id + '?deleteSessions=false', { method: 'DELETE' }), 'WORLD_HAS_SESSIONS', 409);
    expect(services.sessions.get(session.id)).not.toBeNull();
    expect(services.threads.getEntry({sessionId:session.id,threadId:'main'}, entry.id)).not.toBeNull();
    expect(services.worlds.require(world.id).tags).toEqual(['bound']);
    expect(await readFile(join(paths.source, 'original.json'), 'utf8')).toBe('original-world-one');
    expect(await readFile(join(paths.package, 'resource.txt'), 'utf8')).toBe('package-world-one');
  });

  it('previews the count and deletes on a single confirmed request with that count', async () => {
    const world = services.worlds.create(content());
    const url = base + '/' + world.id;
    const count = () => app.request(url + '/session-count');
    expect(await data(await count())).toEqual({ sessionCount: 0 });
    const config = configuration();
    sessionWithEntry(world.id, 'first', config);
    const preview = await count();
    expect(preview.headers.get('Cache-Control')).toBe('no-store');
    expect(await data(preview)).toEqual({ sessionCount: 1 });
    sessionWithEntry(world.id, 'second', config);
    await failure(await app.request(url + '?deleteSessions=true&expectedSessionCount=1', { method:'DELETE' }), 'WORLD_HAS_SESSIONS', 409);
    expect(await data(await count())).toEqual({ sessionCount: 2 });
    expect(await data(await app.request(url + '?deleteSessions=true&expectedSessionCount=2', { method:'DELETE' }))).toEqual({ id: world.id });
    expect(services.sessions.listIdsByWorld(world.id)).toEqual([]);
    await failure(await count(), 'WORLD_NOT_FOUND', 404);
  });

  it('deletes every confirmed session and message beyond a list page while preserving another world', async () => {
    const world = services.worlds.create({ ...content(), tags: ['bound'] });
    const other = services.worlds.create({ ...content(), id: 'world-two', tags: ['keep'] });
    const paths = await resources(world.id);
    const otherPaths = await resources(other.id);
    const config = configuration();
    const linked = Array.from({ length: 25 }, (_, index) => sessionWithEntry(world.id, 'linked-' + index, config));
    const retained = sessionWithEntry(other.id, 'retained', config);
    expect(await data(await app.request(base + '/' + world.id + '?deleteSessions=true', { method: 'DELETE' }))).toEqual({ id: world.id });
    expect(services.worlds.get(world.id)).toBeNull();
    expect(db.prepare('SELECT id FROM runs ORDER BY id').all()).toEqual([{id:retained.entry.runId}]);
    for (const { session, entry } of linked) {
      expect(services.sessions.get(session.id)).toBeNull();
      expect(services.threads.getEntry({sessionId:session.id,threadId:'main'}, entry.id)).toBeNull();
    }
    expect(services.worlds.require(other.id).tags).toEqual(['keep']);
    expect(services.sessions.get(retained.session.id)).not.toBeNull();
    expect(services.threads.getEntry({sessionId:retained.session.id,threadId:'main'}, retained.entry.id)).not.toBeNull();
    expect(services.agents.require(config.agentId)).not.toBeNull();
    expect(services.models.get(config.apiModelConfigId)).not.toBeNull();
    await expect(readdir(paths.root)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await readFile(join(otherPaths.package, 'resource.txt'), 'utf8')).toBe('package-world-two');
  });

  it('rolls back earlier session deletions when a later session has an active run', async () => {
    const world = services.worlds.create({ ...content(), tags: ['bound'] });
    const paths = await resources(world.id);
    const config = configuration();
    const linked = ['a-idle', 'z-running'].map(id => sessionWithEntry(world.id, id, config));
    const permit = services.cache.acquireRun({threadId:'main', sessionId: 'z-running', worldId: world.id, runId: 'running' });
    await failure(await app.request(base + '/' + world.id + '?deleteSessions=true', { method: 'DELETE' }), 'SESSION_WRITE_LOCKED', 409);
    for (const { session, entry } of linked) {
      expect(services.sessions.get(session.id)).not.toBeNull();
      expect(services.threads.getEntry({sessionId:session.id,threadId:'main'}, entry.id)).not.toBeNull();
    }
    expect(services.worlds.require(world.id).tags).toEqual(['bound']);
    expect(await readFile(join(paths.package, 'resource.txt'), 'utf8')).toBe('package-world-one');
    services.cache.releaseRun(permit);
    expect(await data(await app.request(base + '/' + world.id + '?deleteSessions=true', { method: 'DELETE' }))).toEqual({ id: world.id });
  });

  it('rolls back all session deletions if deleting the world record fails', async () => {
    const world = services.worlds.create(content());
    const paths = await resources(world.id);
    const { session, entry } = sessionWithEntry(world.id, 'linked', configuration());
    vi.spyOn(services.worlds, 'deleteRecord').mockImplementationOnce(() => { throw new Error('simulated write failure'); });
    await failure(await app.request(base + '/' + world.id + '?deleteSessions=true', { method: 'DELETE' }), 'INTERNAL_ERROR', 500);
    expect(services.worlds.get(world.id)).not.toBeNull();
    expect(services.sessions.get(session.id)).not.toBeNull();
    expect(services.threads.getEntry({sessionId:session.id,threadId:'main'}, entry.id)).not.toBeNull();
    expect(await readFile(join(paths.package, 'resource.txt'), 'utf8')).toBe('package-world-one');
  });

  it('rejects malformed confirmation flags without deleting any data', async () => {
    const world = services.worlds.create(content());
    sessionWithEntry(world.id, 'linked', configuration());
    for (const value of ['1', '0', '', 'TRUE', 'yes']) {
      await failure(await app.request(base + '/' + world.id + '?deleteSessions=' + value, { method: 'DELETE' }), 'INVALID_REQUEST', 400);
    }
    expect(services.worlds.get(world.id)).not.toBeNull();
    expect(services.sessions.get('linked')).not.toBeNull();
  });

  it('requires access to every session before a confirmed world deletion', async () => {
    const world = services.worlds.create(content());
    const paths = await resources(world.id);
    const config = configuration();
    const linked = ['a-allowed', 'z-denied'].map(id => sessionWithEntry(world.id, id, config));
    const access = vi.fn(async (id: string) => id !== 'z-denied');
    const guarded = new Hono().onError(errorHandler).route(base, worldRoutes(access));
    await failure(await guarded.request(base + '/' + world.id + '?deleteSessions=true', { method: 'DELETE' }), 'SESSION_NOT_FOUND', 404);
    expect(access.mock.calls.map(([id]) => id)).toEqual(['a-allowed', 'z-denied']);
    for (const { session, entry } of linked) {
      expect(services.sessions.get(session.id)).not.toBeNull();
      expect(services.threads.getEntry({sessionId:session.id,threadId:'main'}, entry.id)).not.toBeNull();
    }
    expect(services.worlds.get(world.id)).not.toBeNull();
    expect(await readFile(join(paths.package, 'resource.txt'), 'utf8')).toBe('package-world-one');
  });

  it('refuses an unchecked session created while access authorization was awaiting', async () => {
    const world = services.worlds.create(content());
    const config = configuration();
    sessionWithEntry(world.id, 'old', config);
    const access = vi.fn(async () => {
      await Promise.resolve();
      sessionWithEntry(world.id, 'new', config);
      return true;
    });
    const guarded = new Hono().onError(errorHandler).route(base, worldRoutes(access));
    await failure(await guarded.request(base + '/' + world.id + '?deleteSessions=true', { method: 'DELETE' }), 'WORLD_HAS_SESSIONS', 409);
    expect(services.worlds.get(world.id)).not.toBeNull();
    expect(services.sessions.listIdsByWorld(world.id)).toEqual(['new', 'old']);
    expect(services.threads.getEntry({sessionId:'old',threadId:'main'}, 'old-entry')).not.toBeNull();
    expect(services.threads.getEntry({sessionId:'new',threadId:'main'}, 'new-entry')).not.toBeNull();
  });

  it('retries file cleanup after the database row was deleted on the first attempt', async () => {
    const world = services.worlds.create(content());
    const paths = await resources(world.id);
    const { session, entry } = sessionWithEntry(world.id, 'linked', configuration());
    vi.mocked(rm).mockRejectedValueOnce(Object.assign(new Error('simulated cleanup failure'), { code: 'EACCES' }));
    await failure(await app.request(base + '/' + world.id + '?deleteSessions=true', { method: 'DELETE' }), 'WORLD_FILES_DELETE_FAILED', 500);
    expect(services.worlds.get(world.id)).toBeNull();
    expect(services.sessions.get(session.id)).toBeNull();
    expect(services.threads.getEntry({sessionId:session.id,threadId:'main'}, entry.id)).toBeNull();
    expect(await readFile(join(paths.source, 'original.json'), 'utf8')).toBe('original-world-one');
    expect(await data(await app.request(base + '/' + world.id, { method: 'DELETE' }))).toEqual({ id: world.id });
    await expect(readdir(paths.root)).rejects.toMatchObject({ code: 'ENOENT' });
    await failure(await app.request(base + '/' + world.id, { method: 'DELETE' }), 'WORLD_NOT_FOUND', 404);
  });

  it.each([false, true])('imports a stage referencing an absent plugin and opens its session (legacy declaration: %s)', async legacy => {
    const fixture = worldCardFixture();
    const components = [{id:'MyStage',path:'sr-asset://components/MyStage.tsx'}];
    const card = {...fixture, data:{...fixture.data,ui:{components,stage_main:'MyStage'},...(legacy && {required_plugins:['acme/weather']})}};
    const form = new FormData();
    const archive=await zipBytes([{name:'world.json',data:JSON.stringify(card)},{name:'components/MyStage.tsx',data:"import Panel from 'acme/weather/Panel'; export default Panel"}]);
    form.set('file',new File([new Uint8Array(archive)],'world.zip'));
    const response=await app.request(base+'/import',{method:'POST',body:form});
    if (legacy) { expect(response.status).toBe(422); return; }
    const {item}=await data<{item:WorldDetail}>(response,201);
    expect(item).not.toHaveProperty('requiredPlugins');
    expect(item).not.toHaveProperty('missingPlugins');
    expect(item.ui).toEqual({ components, stage_main: 'MyStage' });
    const {agentId, apiModelConfigId} = configuration();
    const create = createSessionUsecase({...services, transaction:bindTransaction(db), events:new EventHub()});
    expect(create({worldId:item.id, openingId:'start', userCharacterId:'traveler',
      runtimeConfig:{agentId:agentId,apiModelConfigId}}).item.worldId).toBe(item.id);
    const exported = await app.request(base+'/'+item.id+'/export');
    const files = await unzipBytes(new Uint8Array(await exported.arrayBuffer()));
    const exportedData = JSON.parse(files['world.json']!.toString()).data;
    expect(exportedData).not.toHaveProperty('required_plugins');
    expect(exportedData.ui.components).toEqual(components);
  });

  function upload(card: ReturnType<typeof worldCardFixture>, fields: Record<string, string> = {}) {
    const form = new FormData();
    form.set('file', new File([JSON.stringify(card)], 'world.json'));
    for (const [key, value] of Object.entries(fields)) form.set(key, value);
    return app.request(base + '/import', { method: 'POST', body: form });
  }

  async function confirmation(response: Response): Promise<WorldImportConfirmation['conflict']> {
    expect(response.status).toBe(409);
    const body = await response.json();
    expect(body.errorCode).toBe('WORLD_IMPORT_CONFIRMATION');
    return body.data;
  }

  it('fully replaces or clears UI on same-version manual installs, including a new copy', async () => {
    const card = worldCardFixture();
    const first = await data<{item:WorldDetail & {contentKey:string}}>(await upload(card),201);
    let key = first.item.contentKey;
    const rules = [{id:'one',roles:['assistant'],pattern:'one',replacement:{type:'markdown',text:'one'}}];
    for (const ui of [{message_rules:rules},{message_rules:[]},undefined,{}]) {
      const source = {...card,data:{...card.data,ui}};
      const {token} = await confirmation(await upload(source));
      const {item} = await data<{item:WorldDetail & {contentKey:string}}>(await upload(source,{action:'replace',targetId:first.item.id,token}));
      expect(item.ui).toStrictEqual(ui ?? null);
      expect(item.contentKey).not.toBe(key);
      key = item.contentKey;
      const files = await unzipBytes(new Uint8Array(await (await app.request(base+'/'+item.id+'/export')).arrayBuffer()));
      const exported = JSON.parse(files['world.json']!.toString()).data;
      expect(Object.hasOwn(exported,'ui')).toBe(ui !== undefined);
      expect(exported.ui).toStrictEqual(ui);
    }
    const source = {...card,data:{...card.data,ui:{message_rules:rules}}};
    const {token} = await confirmation(await upload(source));
    const copy = await data<{item:WorldDetail}>(await upload(source,{action:'copy',token}),201);
    expect(copy.item.ui).toStrictEqual(source.data.ui);
    expect(services.worlds.require(first.item.id).ui).toEqual({});
  });

  it('serializes duplicate decisions at commit and binds copy and overwrite to the presented file and candidates', async () => {
    const card = worldCardFixture();
    const responses = await Promise.all([upload(card), upload(card)]);
    expect(responses.map(r => r.status).sort()).toEqual([201, 409]);
    const { item } = await data<{ item: WorldDetail }>(responses.find(r => r.status === 201)!, 201);
    const first = await confirmation(responses.find(r => r.status === 409)!);
    expect(first).toMatchObject({ id: card.data.id, candidates: [{ id: item.id, version: '1.0.0' }] });
    const copy = await data<{ item: WorldDetail }>(await upload(card, { action: 'copy', token: first.token }), 201);
    expect(copy.item.id).not.toBe(item.id);
    const duplicates = await confirmation(await upload(card, { action: 'copy', token: first.token }));
    expect(duplicates.candidates).toHaveLength(2);

    card.data.openings[0]!.content = '船已离港。';
    const replace = { action: 'replace', targetId: item.id, token: duplicates.token };
    const changed = await confirmation(await upload(card, replace));
    expect(changed.token).not.toBe(duplicates.token);
    const { session } = sessionWithEntry(item.id, 'keep-story', configuration());
    const updated = await data<{ item: WorldDetail }>(await upload(card, { ...replace, token: changed.token }));
    expect(updated.item).toMatchObject({ id: item.id, openings: card.data.openings, revision: item.revision + 1 });
    expect(services.sessions.require(session.id).worldId).toBe(item.id);
    expect(services.worlds.require(copy.item.id).openings).toEqual(copy.item.openings);
    expect(await readdir(join(root, 'staging'))).toEqual([]);
  });

  it('retains the selected ID on a name match and offers both ID-only and name-only candidates', async () => {
    const card = worldCardFixture();
    const { item } = await data<{ item: WorldDetail }>(await upload(card), 201);
    const previousKey = services.worlds.contentKey(item.id);
    const oldIndex = join(services.worlds.paths(item.id).root, 'releases.json');
    await writeFile(oldIndex, '{}');
    const otherId = '11dafed1-33ae-4a32-a909-dfb6b70bdece';
    card.data.id = otherId;
    card.data.publication.release.version = '0.9.0';
    card.data.name = '  雾港  ';
    const sameName = await confirmation(await upload(card));
    expect(sameName).toMatchObject({ id: otherId, version: '0.9.0', candidates: [{ id: item.id, version: '1.0.0' }] });
    const {session} = sessionWithEntry(item.id, 'keep-on-replace', configuration());
    const incompatible = structuredClone(card);
    incompatible.data.characters[0]!.id = 'another';
    const warning = await confirmation(await upload(incompatible));
    const refused = await upload(incompatible, { action:'replace', targetId:item.id, token:warning.token });
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({errorCode:'WORLD_UPDATE_INCOMPATIBLE'});
    expect(services.worlds.require(item.id).id).toBe(worldCardFixture().data.id);
    expect(services.worlds.contentKey(item.id)).toBe(previousKey);
    expect(await readFile(oldIndex, 'utf8')).toBe('{}');
    const replacement = await data<{ item: WorldDetail }>(await upload(card, { action:'replace', targetId:item.id, token:sameName.token }));
    expect(services.worlds.contentKey(item.id)).not.toBe(previousKey);
    expect(replacement.item.id).toBe(item.id);
    expect(services.sessions.require(session.id).worldId).toBe(item.id);
    await expect(readFile(oldIndex)).rejects.toMatchObject({code:'ENOENT'});

    const other = worldCardFixture();
    const warning2 = await confirmation(await upload(other));
    const { item: copy } = await data<{ item: WorldDetail }>(await upload(other, { action:'copy', token:warning2.token }), 201);
    expect(copy.id).not.toBe(other.data.id);
    const exported = await app.request(base + '/' + copy.id + '/export');
    const entries = await unzipBytes(new Uint8Array(await exported.arrayBuffer()));
    expect(JSON.parse(entries['world.json']!.toString()).data.id).toBe(copy.id);
    await jsonRequest('/' + item.id, 'PATCH', { expectedRevision: replacement.item.revision, name: 'Renamed' });
    const priority = await confirmation(await upload(other));
    expect(priority.candidates.map(candidate => candidate.id).sort()).toEqual([item.id, copy.id].sort());
    expect(copy.id).not.toBe(item.id);
  });

  it('imports multipart JSON and exports the current card as ZIP with a safe Unicode filename', async () => {
    const fixture = worldCardFixture();
    const sprites = [{ type: 'sprite', items: [{ id: 'default', asset: 'https://images.example/traveler.webp', prompt: '平静' }] }];
    const original = JSON.stringify({ ...fixture, data: { ...fixture.data, resources: sprites } });
    const form = new FormData();
    form.set('file', new File([original], 'old-upload.json', { type: 'application/json' }));
    const imported = await data<{ item: WorldDetail }>(
      await app.request(base + '/import', { method: 'POST', body: form }), 201);
    expect(imported).not.toHaveProperty('warnings');
    expect(imported.item.name).toBe('雾港');
    expect(imported.item).not.toHaveProperty('spec');
    await jsonRequest('/' + imported.item.id, 'PATCH', { name: '新 名称', tags: ['现在'] });
    const response = await app.request(base + '/' + imported.item.id + '/export');
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('application/zip');
    expect(response.headers.get('Content-Disposition')).toBe(
      'attachment; filename="world.zip"; filename*=UTF-8\'\'' + encodeURIComponent('新 名称.zip'));
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    const exported = await unzipBytes(new Uint8Array(await response.arrayBuffer()));
    const card = JSON.parse(exported['world.json']!.toString());
    expect(card).toMatchObject({ spec_version: '0.8', data: { name: '新 名称', tags: ['现在'] } });
    expect(card).not.toHaveProperty('spec');
    expect(card.data.resources).toEqual(sprites);
    const source = await app.request(base + '/' + imported.item.id + '/original');
    expect(await source.text()).toBe(original);
    await vi.waitFor(async () => expect(await readdir(join(root, 'staging'))).toEqual([]));

    const head = await app.request(base + '/' + imported.item.id + '/export', { method: 'HEAD' });
    expect(head.status).toBe(200);
    expect(Number(head.headers.get('Content-Length'))).toBeGreaterThan(0);
    expect(await head.text()).toBe('');
    await vi.waitFor(async () => expect(await readdir(join(root, 'staging'))).toEqual([]));
    await failure(await app.request(base + '/missing/export'), 'WORLD_NOT_FOUND', 404);
  });

  it('imports ZIP resources through multipart', async () => {
    const bytes = await zipBytes([
      { name: 'world.json', data: JSON.stringify(worldCardFixture()) },
      { name: 'assets/asset.txt', data: 'resource' },
    ]);
    const form = new FormData();
    form.set('file', new File([new Uint8Array(bytes)], 'different-upload.zip'));
    const { item } = await data<{ item: WorldDetail }>(await app.request(base + '/import', { method: 'POST', body: form }), 201);
    expect(await (await app.request('/api/v1/assets/worlds/' + item.id + '/assets/asset.txt')).text()).toBe('resource');
  });

  it('rejects invalid multipart and oversized files with the ordinary error envelope', async () => {
    await failure(await app.request(base + '/import', { method: 'POST', body: '{}' }), 'INVALID_REQUEST', 400);
    for (const [name, bytes, code, status] of [
      ['card.json', '{broken', 'INVALID_WORLD_CARD', 422],
      ['card.txt', '{}', 'INVALID_WORLD_ORIGINAL_FORMAT', 400],
      ['card.json', 'x'.repeat(1025), 'PAYLOAD_TOO_LARGE', 413],
    ] as const) {
      const form = new FormData();
      form.set('file', new File([bytes], name));
      await failure(await app.request(base + '/import', { method: 'POST', body: form }), code, status);
    }
    expect(services.worlds.list()).toEqual([]);
  });

  it('bounds actual multipart bytes before parsing even without or with a false Content-Length', async () => {
    const importSpy = vi.fn(createManualWorldImport({ ...services, events: new EventHub(), cancelUpdates: () => {} }));
    const bounded = new Hono().onError(errorHandler).route(base, worldRoutes(undefined, importSpy));
    const variants: Record<string, string>[] = [{}, { 'content-length': '1' }, { 'transfer-encoding': 'chunked' }];
    for (const extra of variants) {
      const cancel = vi.fn();
      const chunk = new Uint8Array(600000);
      const body = new ReadableStream<Uint8Array>({
        pull(controller) { controller.enqueue(chunk); },
        cancel,
      });
      const init: RequestInit & { duplex: 'half' } = {
        method: 'POST', body, duplex: 'half',
        headers: { 'content-type': 'multipart/form-data; boundary=test', ...extra },
      };
      const request = new Request('http://localhost' + base + '/import', init);
      await failure(await bounded.request(request), 'PAYLOAD_TOO_LARGE', 413);
      await vi.waitFor(() => expect(cancel).toHaveBeenCalled());
    }
    expect(importSpy).not.toHaveBeenCalled();
    expect(services.worlds.list()).toEqual([]);
  });

  it('downloads preserved JSON and ZIP originals as exact bytes with fixed original names', async () => {
    for (const format of ['json', 'zip'] as const) {
      const world = services.worlds.create({ ...content(), id: 'source-' + format, name: '当前世界名称' });
      const bytes = format === 'json' ? Buffer.from('{"old":"original"}\n') : Buffer.from([80, 75, 3, 4, 0, 255]);
      await services.worlds.saveOriginal(world.id, format, bytes);
      const response = await app.request(base + '/' + world.id + '/original');
      expect(response.status).toBe(200);
      expect(response.headers.get('Content-Type')).toBe(format === 'json' ? 'application/json' : 'application/zip');
      expect(response.headers.get('Content-Disposition')).toBe('attachment; filename="original.' + format + '"');
      expect(response.headers.get('Content-Length')).toBe(String(bytes.byteLength));
      expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
      expect(Buffer.from(await response.arrayBuffer())).toEqual(bytes);
    }
    const withoutOriginal = services.worlds.create({ ...content(), id: 'no-source' });
    await failure(await app.request(base + '/' + withoutOriginal.id + '/original'), 'WORLD_ORIGINAL_NOT_FOUND', 404);
    await failure(await app.request(base + '/missing/original'), 'WORLD_NOT_FOUND', 404);
  });

  it('streams nested package resources with MIME headers and rejects unsafe or missing paths', async () => {
    const world = services.worlds.create(content());
    expect((await app.request('/api/v1/assets/worlds/' + world.id + '/assets/absent.png')).status).toBe(404);
    const directory = services.worlds.paths(world.id).package;
    await mkdir(join(directory, 'assets'), { recursive: true });
    const media = Buffer.alloc(192 * 1024, 58);
    await writeFile(join(directory, 'assets', 'scene.mp4'), media);
    const response = await app.request('/api/v1/assets/worlds/' + world.id + '/assets/scene.mp4');
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('video/mp4');
    expect(response.headers.get('Content-Disposition')).toBeNull();
    expect(response.headers.get('Content-Security-Policy')).toContain('sandbox');
    expect(Buffer.from(await response.arrayBuffer())).toEqual(media);
    const head = await app.request('/api/v1/assets/worlds/' + world.id + '/assets/scene.mp4', { method: 'HEAD' });
    expect(head.status).toBe(200);
    expect(head.headers.get('Content-Length')).toBe(String(media.byteLength));
    expect(await head.text()).toBe('');
    await failure(await app.request('/api/v1/assets/worlds/' + world.id + '/%2e%2e%2fsource%2foriginal.json'), 'INVALID_REQUEST', 400);
    await failure(await app.request('/api/v1/assets/worlds/' + world.id + '/assets%5csecret'), 'INVALID_REQUEST', 400);
    expect((await app.request('/api/v1/assets/worlds/' + world.id + '/assets/absent.png')).status).toBe(404);
    await writeFile(join(root, 'outside.txt'), 'outside');
    await symlink(join(root, 'outside.txt'), join(directory, 'assets', 'link.txt'));
    await failure(await app.request('/api/v1/assets/worlds/' + world.id + '/assets/link.txt'), 'INVALID_WORLD_PACKAGE_FILE', 400);
    expect((await app.request('/api/v1/assets/worlds/missing/assets/scene.mp4')).status).toBe(404);
  });

  it('serves audio ranges from either owner, with empty misses and no dependency on a session', async () => {
    const world = services.worlds.create(content());
    const packageDir = services.worlds.paths(world.id).package;
    const pluginDir = join(root, 'plugin-data', 'acme', 'reader', 'media');
    const wave = Buffer.alloc(2044);
    wave.write('RIFF'); wave.writeUInt32LE(wave.length - 8, 4); wave.write('WAVEfmt ', 8);
    wave.writeUInt32LE(16, 16); wave.writeUInt16LE(1, 20); wave.writeUInt16LE(1, 22);
    wave.writeUInt32LE(8000, 24); wave.writeUInt32LE(16000, 28);
    wave.writeUInt16LE(2, 32); wave.writeUInt16LE(16, 34); wave.write('data', 36);
    wave.writeUInt32LE(wave.length - 44, 40);
    for (const directory of [join(packageDir, 'assets', 'generated'), join(pluginDir, 'voices')]) {
      await mkdir(directory, { recursive: true });
      await writeFile(join(directory, '片段.wav'), wave);
    }
    const name = encodeURIComponent('片段.wav');
    const paths = ['/api/v1/assets/worlds/' + world.id + '/assets/generated/' + name,
      '/api/v1/assets/plugins/acme/reader/voices/' + name];
    for (const path of paths) {
      const full = await app.request(path);
      expect(full.headers.get('content-type')).toBe('audio/wav');
      expect(Buffer.from(await full.arrayBuffer())).toEqual(wave);
      const partial = await app.request(path, { headers: {range:'bytes=40-51'} });
      expect(partial.status).toBe(206);
      expect(partial.headers.get('content-range')).toBe('bytes 40-51/2044');
      expect(Buffer.from(await partial.arrayBuffer())).toEqual(wave.subarray(40,52));
      const head = await app.request(path, { method:'HEAD', headers:{range:'bytes=-10'} });
      expect(head.headers.get('content-length')).toBe('10');
      expect(await head.text()).toBe('');
      const outside = await app.request(path, {headers:{range:'bytes=2044-'}});
      expect(outside.status).toBe(416);
      expect(outside.headers.get('content-range')).toBe('bytes */2044');
    }
    await symlink(packageDir, join(pluginDir, 'other'));
    for (const path of ['/api/v1/assets/plugins/acme/reader/other/assets/generated/' + name,
      paths[1]!.replace('/acme/', '/other/'), paths[0]! + '.missing']) {
      const missing = await app.request(path);
      expect(missing.status).toBe(404);
      expect(await missing.text()).toBe('');
    }
    for (const method of ['GET', 'HEAD'])
      expect((await app.request(base + '/' + world.id + '/resources/assets/generated/' + name, {method})).status).toBe(404);
  });
});

it('round-trips the complete UI via import, detail, management, stage, source reads and export', async () => {
  const card = worldCardFixture();
  const presentation = {type:'component',component:'Main'};
  const ui = {
    components:[{id:'Main',path:'sr-asset://components/Main.tsx'}],stage_main:'Main',
    stage_slots:['header','sidebar'].map(slot=>({id:slot,slot,component:'Main'})),
    message_rules:[presentation,{type:'markdown',text:'hello'},{type:'html',text:'<b>hello</b>'}]
      .map((replacement,index)=>({id:String(index),roles:['assistant'],pattern:'hello',replacement})),
  };
  const manifest = {...card,data:{...card.data,ui,presentation,
    characters:card.data.characters.map(c=>({...c,presentation})),openings:card.data.openings.map(o=>({...o,presentation}))}};
  const component = 'export default function Main(){return null}';
  const bytes = await zipBytes([{name:'world.json',data:JSON.stringify(manifest)},{name:'components/Main.tsx',data:component}]);
  const form = new FormData();
  form.set('file', new File([new Uint8Array(bytes)],'world.zip'));
  const {item} = await data<{item:WorldDetail & {contentKey:string}}>(await app.request(base+'/import',{method:'POST',body:form}),201);
  const path = base+'/'+item.id;
  const detail = await data<{item:WorldDetail}>(await app.request(path));
  const edited = await data<{item:WorldDetail}>(await jsonRequest('/'+item.id,'PATCH',{expectedRevision:item.revision,name:'Local'}));
  const stage = projectStage(services.worlds.require(item.id),item.contentKey);
  for (const view of [item,detail.item,edited.item,stage]) {
    expect(view.ui).toStrictEqual(ui);
    for (const key of ['components','stageComponent','stageExtensions','messageRender']) expect(view).not.toHaveProperty(key);
  }
  expect(JSON.parse(String(db.prepare('SELECT ui_json FROM worlds WHERE id=?').get(item.id)?.ui_json))).toStrictEqual(ui);
  await failure(await jsonRequest('/'+item.id,'PATCH',{expectedRevision:edited.item.revision,ui:null}),'INVALID_REQUEST',400);
  expect((await app.request(path+'/components')).status).toBe(404);
  const sources = await data(await app.request(path+'/ui/component-sources'));
  expect(sources).toEqual({contentKey:item.contentKey,items:[{id:'Main',component}],errors:{}});
  expect(Buffer.from(await (await app.request(path+'/original')).arrayBuffer())).toEqual(bytes);
  const exported = new Uint8Array(await (await app.request(path+'/export')).arrayBuffer());
  const entries = await unzipBytes(exported);
  expect(JSON.parse(entries['world.json']!.toString()).data).toEqual({...manifest.data,name:'Local'});
  const copy = await createImportWorld(services)({format:'zip',bytes:exported},'ui-copy');
  expect(copy.ui).toStrictEqual(ui);

  const snapshot = join(root, 'database.sqlite');
  db.prepare('VACUUM INTO ?').run(snapshot);
  const reopened = openDatabase(snapshot, root);
  try {
    const { worlds } = createServices(reopened, root);
    for (const id of [item.id, copy.id]) expect(worlds.require(id).ui).toStrictEqual(ui);
    expect(reopened.prepare('PRAGMA integrity_check').get()?.integrity_check).toBe('ok');
    expect(reopened.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  } finally { reopened.close(); }
});

it('does not mask corrupted stored UI or couple asset, original and list reads to it', async () => {
  const card = worldCardFixture();
  const bytes = await zipBytes([{name:'world.json',data:JSON.stringify(card)},{name:'assets/file.txt',data:'ok'}]);
  const world = await createImportWorld(services)({format:'zip',bytes});
  const path = base+'/'+world.id;
  db.exec('PRAGMA ignore_check_constraints=ON');
  for (const json of ['broken','null','[]','{"settings":"x"}','{"stage_main":"Missing"}','{"message_rules":{"rules":[]}}']) {
    db.prepare('UPDATE worlds SET ui_json=? WHERE id=?').run(json,world.id);
    for (const suffix of ['', '/export', '/ui/component-sources']) {
      await failure(await app.request(path+suffix),'INVALID_WORLD_CARD',422);
    }
    expect(() => services.worlds.require(world.id)).toThrow('$.data.ui');
    const {items} = await data<{items:WorldListItem[]}>(await app.request(base));
    expect(items[0]).not.toHaveProperty('ui');
    expect(Buffer.from(await (await app.request(path+'/original')).arrayBuffer())).toEqual(bytes);
    expect(await (await app.request('/api/v1/assets/worlds/'+world.id+'/assets/file.txt')).text()).toBe('ok');
  }
  db.prepare('UPDATE worlds SET ui_json=NULL,presentation_json=? WHERE id=?')
    .run(JSON.stringify({type:'component',component:'Missing'}),world.id);
  expect(() => services.worlds.require(world.id)).toThrow('$.data.presentation.component');
});
