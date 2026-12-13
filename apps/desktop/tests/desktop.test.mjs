import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { desktopDataRoot, webOrigin, stageOrigin, authHeader, managementPage, sidebarMaterial, stagePage } from '../src/config.ts';
import { surface } from '../src/surfaces.ts';
import { remoteVault, windowsVault } from '../src/credentials.ts';
import { stagePolicy } from '../../web/entry-policy.ts';

test('sidebar uses the native material available on the running OS', () => {
  assert.equal(sidebarMaterial('darwin', '25.0.0'), 'sidebar');
  assert.equal(sidebarMaterial('win32', '10.0.22621'), 'acrylic');
  assert.equal(sidebarMaterial('win32', '10.0.26100'), 'acrylic');
  assert.equal(sidebarMaterial('win32', '10.0.22000'), undefined);
  assert.equal(sidebarMaterial('win32', '10.0.19045'), undefined);
});

test('desktop selects native app data regardless of the source checkout', () => {
  assert.equal(desktopDataRoot('win32', 'unused', 'C:\\Users\\玩家\\AppData\\Local'), 'C:\\Users\\玩家\\AppData\\Local\\SillyRealms\\data');
  assert.equal(desktopDataRoot('darwin', '/Users/玩家'), '/Users/玩家/Library/Application Support/SillyRealms/data');
  assert.throws(() => desktopDataRoot('win32', 'unused', 'relative'));
});

test('only SPA documents and isolated stage entries may navigate', () => {
  assert.equal(managementPage(new URL('/worlds/world-one', webOrigin)), true);
  for (const path of ['/api', '/api/v1/assets/worlds/a/file.svg', '/assets/index.js', '/frame.html']) {
    assert.equal(managementPage(new URL(path, webOrigin)), false);
  }
  assert.equal(managementPage(new URL(stageOrigin)), false);
  assert.equal(stagePage(new URL('/world-component.html', stageOrigin)), false);
  assert.equal(stagePage(new URL('/frame.html', webOrigin)), false);
  assert.equal(stagePage(new URL('/frame.html', stageOrigin)), true);
  assert.match(stagePolicy([webOrigin]), /connect-src 'self' http: https: ws: wss:/);
});

test('business API requires the desktop secret, stage has no API; public assets are read-only', async () => {
  let calls = 0;
  const api = { secret: 'session-token', listener(req) { calls++; assert.equal(req.headers[authHeader], undefined); } };
  async function send(path, method = 'GET', headers = {}, isolated = false) {
    const res = { status: 200, setHeader() {}, writeHead(status) { this.status = status; return this; }, end() {} };
    const host = new URL(isolated ? stageOrigin : webOrigin).host;
    await surface('.', isolated ? undefined : api)({ url: path, method, headers: { host, ...headers } }, res);
    return res.status;
  }
  assert.equal(await send('/api/v1/runtime/config'), 403);
  assert.equal(await send('/api/v1/runtime/config', 'GET', { [authHeader]: api.secret }), 200);
  assert.equal(await send('/api/v1/assets/worlds/w/assets/a.png'), 200);
  assert.equal(await send('/api/v1/assets/worlds/w/assets/a.png', 'POST'), 403);
  assert.equal(await send('/api/v1/runtime/config', 'GET', { [authHeader]: api.secret }, true), 404);
  assert.equal(await send('/api/v1/runtime/config', 'GET', { host: 'example.org', [authHeader]: api.secret }), 400);
  assert.equal(await send('/api/v1/assets/plugins/acme/reader/voices/a.wav', 'HEAD'), 200);
  assert.equal(await send('/api/v1/worlds/w/resources/assets/a.png'), 403);
  assert.equal(calls, 3);
});

test('credential bridge preserves missing, update, failure and delete outcomes', async t => {
  const root = await mkdtemp(join(tmpdir(), 'sr-desktop-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  let available = true;
  const vault = windowsVault(root, {
    async isAsyncEncryptionAvailable() { return available; },
    async encryptStringAsync(value) { return Buffer.from(value).reverse(); },
    async decryptStringAsync(bytes) { return { result: Buffer.from(bytes).reverse().toString() }; },
  });
  const bridge = remoteVault(call => { void vault(call).then(bridge.receive); });
  const ref = 'v34:' + 'a'.repeat(24) + ':test';
  assert.equal(await bridge.store.has(ref), false);
  assert.equal(await bridge.store.get(ref), null);
  await bridge.store.set(ref, 'example');
  assert.equal(await bridge.store.get(ref), 'example');
  const dir = join(root, 'credentials');
  const files = await readdir(dir);
  assert.equal(files.length, 1);
  assert.notEqual(await readFile(join(dir, files[0]), 'utf8'), 'example');
  await bridge.store.set(ref, 'another');
  available = false;
  await assert.rejects(bridge.store.set(ref, 'unused'));
  available = true;
  assert.equal(await bridge.store.get(ref), 'another');
  await bridge.store.delete(ref);
  assert.equal(await bridge.store.has(ref), false);
});
