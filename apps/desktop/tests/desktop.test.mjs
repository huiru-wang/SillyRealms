import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { desktopDataRoot, webOrigin, managementPage, sidebarMaterial, stagePage } from '../src/config.ts';
import {stageOrigin} from '@sillyrealms/contracts/native';
import {windowsVault} from '../src/credentials.ts';
import {remoteVault} from '@sillyrealms/server';

test('sidebar uses the native material available on the running OS', () => {
  assert.equal(sidebarMaterial('darwin', '25.0.0'), 'sidebar');
  assert.equal(sidebarMaterial('win32', '10.0.22621'), 'acrylic');
  assert.equal(sidebarMaterial('win32', '10.0.26100'), 'acrylic');
  assert.equal(sidebarMaterial('win32', '10.0.22000'), undefined);
  assert.equal(sidebarMaterial('win32', '10.0.19045'), undefined);
});

test('desktop selects native app data regardless of the source checkout', () => {
  assert.equal(desktopDataRoot('win32', 'unused', 'C:\\Users\\玩家\\AppData\\Local'), 'C:\\Users\\玩家\\AppData\\Local\\SillyRealms Next\\data');
  assert.equal(desktopDataRoot('darwin', '/Users/玩家'), '/Users/玩家/Library/Application Support/SillyRealms Next/data');
  assert.throws(() => desktopDataRoot('win32', 'unused', 'relative'));
});

test('only SPA documents and isolated stage entries may navigate', () => {
  assert.equal(managementPage(new URL('/?page=worlds&id=world-one', webOrigin)), true);
  for (const path of ['/api', '/api/v1/assets/worlds/a/file.svg', '/assets/index.js', '/frame.html']) {
    assert.equal(managementPage(new URL(path, webOrigin)), false);
  }
  assert.equal(managementPage(new URL(stageOrigin)), false);
  assert.equal(stagePage(new URL('/world-component.html', stageOrigin)), false);
  assert.equal(stagePage(new URL('/frame.html', webOrigin)), false);
  assert.equal(stagePage(new URL('/frame.html', stageOrigin)), true);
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
  const ref = 'sr:' + 'a'.repeat(64) + ':test:demo';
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
