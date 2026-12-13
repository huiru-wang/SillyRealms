import { Hono } from 'hono';
import { mkdtemp, readFile, readdir, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { mountAssetRoutes } from '../../app/mount.js';
import { createServices } from '../../app/services.js';
import { openDatabase } from '../../infrastructure/database/connection.js';
import { errorHandler } from '../../platform/http/response.js';
import { fixtureOfficialId, testPluginDistribution } from '../../testing/plugin-distribution.js';
import { createExportWorld, createImportWorld } from '../../domains/worlds/index.js';
import { unzipBytes, worldCardFixture } from '../../testing/world-archive.js';

let root: string, worldId: string, worldURL: string, pluginURL: string;
let db: ReturnType<typeof openDatabase>;
let services: ReturnType<typeof createServices>;
let app: Hono;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'sr-assets-'));
  db = openDatabase(':memory:');
  services = createServices(db, root, undefined, testPluginDistribution());
  await services.plugins.initialize();
  services.settings.ensure({defaultPresetId:null, defaultApiModelConfigId:null});
  const world = await createImportWorld(services)({format:'json', bytes:Buffer.from(JSON.stringify(worldCardFixture()))});
  worldId = world.id;
  worldURL = '/api/v1/assets/worlds/' + worldId + '/assets/';
  pluginURL = '/api/v1/assets/plugins/' + fixtureOfficialId + '/';
  app = new Hono().onError(errorHandler);
  mountAssetRoutes(app, services);
});
afterEach(async () => {
  db.close();
  await rm(root, {recursive:true, force:true});
});

const headers = {'content-type':'application/octet-stream'};
function post(path: string, body: BodyInit) {
  return app.request(path, {method:'POST', headers, body, duplex:'half'} as RequestInit);
}

it('immediately reads new and replaced files with accurate cache identity, ranges and no business writes', async () => {
  const before = db.prepare('SELECT total_changes() AS n').get();
  const changes = await post(worldURL + '角色/猫.png', 'abcd');
  expect(changes.status).toBe(201);
  expect((await changes.json()).data).toBe('sr-asset://assets/角色/猫.png');
  const first = await app.request(worldURL + '角色/猫.png');
  const etag = first.headers.get('etag')!;
  expect(await first.text()).toBe('abcd');
  const replaced = await post(worldURL + '角色/猫.png', 'efgh');
  expect(replaced.status).toBe(200);
  expect((await replaced.json()).data).toBe('sr-asset://assets/角色/猫.png');
  const current = await app.request(worldURL + '角色/猫.png', {headers:{'if-none-match':etag}});
  expect(current.status).toBe(200);
  expect(current.headers.get('etag')).not.toBe(etag);
  expect(await current.text()).toBe('efgh');
  expect((await post(pluginURL + 'voices/片头.wav', '12345')).status).toBe(201);
  const byteRange = await app.request(pluginURL + 'voices/片头.wav', {headers:{range:'bytes=1-2'}});
  expect(byteRange.status).toBe(206);
  expect(await byteRange.text()).toBe('23');
  expect((await app.request(pluginURL + 'voices/片头.wav', {headers:{range:'bytes=9-10'}})).status).toBe(416);
  const writer = services.assets;
  const plugin = {kind:'plugin' as const, id:fixtureOfficialId};
  expect(await writer.write(plugin, 'empty', new Uint8Array())).toBe('sr-asset://plugins/' + fixtureOfficialId + '/empty');
  expect(await readFile(join(root, 'plugin-data', fixtureOfficialId, 'media', 'empty'))).toHaveLength(0);
  expect(db.prepare('SELECT total_changes() AS n').get()).toEqual(before);
});

it('counts streamed bytes, includes exactly 100 MB, and cleans up rejected overwrites', async () => {
  const url = pluginURL + 'large';
  function bytes(count: number) {
    const chunk = new Uint8Array(1_000_000);
    return new ReadableStream<Uint8Array>({pull(stream) {
      if (!count) { stream.close(); return; }
      const segment = chunk.subarray(0, count);
      stream.enqueue(segment);
      count -= segment.length;
    }});
  }
  expect((await post(url, bytes(100_000_000))).status).toBe(201);
  expect((await post(url, bytes(100_000_001))).status).toBe(413);
  const head = await app.request(url, {method:'HEAD'});
  expect(head.headers.get('content-length')).toBe('100000000');
  expect(await readdir(join(root, 'staging'))).not.toContainEqual(expect.stringMatching(/^asset-/));
});

it('publishes whole files under concurrent writes and rejects invalid destinations', async () => {
  const url = pluginURL + 'intro';
  const replies = await Promise.all(['a','b','c'].map(x => post(url, x.repeat(64))));
  expect(replies.map(r => r.status).sort()).toEqual([200,200,201]);
  expect(await (await app.request(url)).text()).toMatch(/^(a{64}|b{64}|c{64})$/);
  expect((await post(url + '/child','x')).status).toBe(409);
  const dir = join(root,'plugin-data',fixtureOfficialId,'media');
  await symlink(tmpdir(), join(dir,'link'));
  expect((await post(pluginURL + 'link/child','x')).ok).toBe(false);
  expect((await post(worldURL + 'sr-stage-npm.cjs','x')).ok).toBe(false);
  expect((await post(worldURL.replace(/assets\/$/, 'components/root.tsx'),'x')).ok).toBe(false);
  expect((await app.request(url, {method:'POST', body:'text'})).status).toBe(415);
});

it('discards an interrupted upload and preserves the previous world file', async () => {
  await post(worldURL + 'portrait','previous');
  const controller = new AbortController();
  let start!: () => void;
  const started = new Promise<void>(r => { start = r; });
  const source = new ReadableStream<Uint8Array>({pull(stream) {stream.enqueue(new Uint8Array(256)); start(); return new Promise(() => {});}});
  const write = services.assets.write({kind:'world',id:worldId},'portrait',source,controller.signal);
  await started;
  controller.abort();
  await expect(write).rejects.toThrow();
  expect(await (await app.request(worldURL + 'portrait')).text()).toBe('previous');
  expect(await readdir(join(root,'staging'))).not.toContainEqual(expect.stringMatching(/^asset-/));
});

it('exports written world assets alongside the definition and keeps the original import bytes', async () => {
  await services.assets.write({kind:'world',id:worldId}, 'nested/portrait.png', Uint8Array.of(1,2,3));
  const exported = await createExportWorld(services)(worldId);
  const files = await unzipBytes(new Uint8Array(await new Response(exported.body).arrayBuffer()));
  expect(files['assets/nested/portrait.png']).toEqual(Buffer.from([1,2,3]));
  const original = await services.worlds.openOriginal(worldId);
  expect(await new Response(original.body).text()).toBe(JSON.stringify(worldCardFixture()));
});

it('rejects a pending write if the world is deleted or the installed plugin is replaced', async () => {
  for (const kind of ['world','plugin'] as const) {
    let end!: () => void;
    const source = new ReadableStream<Uint8Array>({start(stream) {
      stream.enqueue(Uint8Array.of(1));
      end = () => stream.close();
    }});
    const id = kind === 'world' ? worldId : fixtureOfficialId;
    const pending = services.assets.write({kind,id}, 'pending.png', source);
    if (kind === 'world') await services.worlds.delete(worldId);
    else await services.plugins.initialize();
    end();
    await expect(pending).rejects.toThrow();
    const missing = await app.request((kind === 'world' ? worldURL : pluginURL) + 'pending.png');
    expect(missing.status).toBe(404);
    expect(await missing.text()).toBe('');
  }
});
