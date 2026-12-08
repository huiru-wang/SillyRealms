// Exercise the packaged JS on the host with a disposable workspace and the same private fd protocol.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import { Worker } from 'node:worker_threads';
import { authHeader, stageOrigin, webOrigin } from '../../../scripts/runtime-origins.ts';

const resources = resolve(process.argv[2] || 'apps/android/build/content');
const manifest = JSON.parse(await readFile(join(resources, 'data/initial/manifest.json')));
const root = await mkdtemp(join(tmpdir(), 'sr-android-check-'));
const token = randomBytes(32).toString('hex');
const child = spawn(process.execPath, [join(resources, 'runtime/service.cjs'), '3'], {
  stdio: ['ignore', 'inherit', 'inherit', 'pipe'],
});
const control = child.stdio[3];
const exited = once(child, 'exit');
const deadline = setTimeout(() => child.kill('SIGKILL'), 45000);
const send = data => control.write(JSON.stringify(data) + '\n');
try {
  const lines = createInterface({ input: control });
  const ready = once(lines, 'line');
  send({ type: 'start', resources, root, token });
  const [line] = await Promise.race([ready, exited.then(() => { throw Error('runtime exited before ready'); })]);
  assert.deepEqual(JSON.parse(line), {type: 'ready'});
  const api = async path => {
    const response = await fetch(webOrigin + '/api/v1/' + path, { headers: { [authHeader]: token } });
    assert.equal(response.status, 200, path);
    return (await response.json()).data;
  };
  assert.equal((await fetch(webOrigin + '/api/v1/runtime/config')).status, 403);
  assert.equal((await fetch(stageOrigin + '/api/v1/runtime/config')).status, 404);
  assert.equal((await fetch(stageOrigin + '/frame.html')).status, 200);
  assert.equal((await fetch(stageOrigin + '/world-component.html')).status, 404);
  assert.equal((await api('runtime/config')).stage.origin, stageOrigin);
  const worlds = await api('worlds');
  assert.equal(worlds.items.length, manifest.worlds.length);
  const providers = await api('providers/models');
  assert.ok(providers.items.length > 0);
  const worker = new Worker(join(resources, 'runtime/worker.mjs'), { execArgv: [] });
  try {
    const message = once(worker, 'message');
    worker.postMessage({ nodes: [{id: 'probe', prompt: '<%- user.name %>'}],
      data: {user: {id: 'probe', name: 'SR'}, state: {}, characters: [], lorebook: {entries: []}}, bodies: [] });
    const [reply] = await message;
    assert.deepEqual(reply, {output: ['SR']});
  } finally { await worker.terminate(); }
  send({type: 'stop'});
  assert.equal((await exited)[0], 0);
  const database = new DatabaseSync(join(root, 'database.sqlite'), {readOnly: true});
  try {
    assert.equal(database.prepare('PRAGMA quick_check').get().quick_check, 'ok');
    assert.equal(database.prepare('SELECT count(*) AS total FROM worlds').get().total, manifest.worlds.length);
  } finally { database.close(); }
  console.log('Android payload on host:', worlds.items.length, 'worlds,', providers.items.length, 'providers; SQLite, EJS and origin checks passed');
} finally {
  clearTimeout(deadline);
  if (child.exitCode === null && child.signalCode === null) { child.kill('SIGKILL'); await exited; }
  await rm(root, {recursive: true, force: true});
}
