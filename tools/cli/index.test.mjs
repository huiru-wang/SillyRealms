import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {summarize} from './output.mjs';

test('groups repeated bundler diagnostics and keeps other warnings', () => {
  assert.deepEqual([...summarize([
    'file.js: A comment', '/* comment */', 'contains an annotation that Rollup cannot interpret',
    '(!) Some chunks are larger than 500 kB', '- Consider splitting',
    '(!) Some chunks are larger than 500 kB', 'unknown warning',
  ])], ['Rollup 忽略了位置无效的注解', '前端资源包超过 Vite 建议大小', 'unknown warning']);
});

async function workspace(t, build) {
  const cwd = await mkdtemp(join(tmpdir(), 'sr-cli-'));
  t.after(() => rm(cwd, {recursive: true, force: true}));
  async function put(path, source) {
    await mkdir(join(cwd, path, '..'), {recursive: true});
    await writeFile(join(cwd, path), source);
  }
  await put('package.json', '{"private":true,"type":"module"}');
  await put('pnpm-workspace.yaml', 'packages:\n  - apps/*\n');
  await put('apps/web/package.json', '{"name":"web","scripts":{"build":"echo frontend"}}');
  await put('apps/server/package.json', '{"name":"server","scripts":{"build":"node build.mjs"}}');
  await put('apps/server/build.mjs', build);
  await put('distribution/build.mjs', 'console.log("distribution built")');
  function run(...args) {
    const child = spawnSync(process.execPath, [join(import.meta.dirname, 'index.mjs'), ...args], {
      cwd, encoding: 'utf8', timeout: 15000, env: {...process.env, CI: 'true', FORCE_COLOR: '0'},
    });
    assert.ifError(child.error);
    return {code: child.status, text: child.stdout + child.stderr};
  }
  return {put, run};
}

test('dev stops at a failed package and prints the actual diagnostic in plain text', async t => {
  const {run, put} = await workspace(t, 'console.log("src/index.ts(1,7): error TS2339: missing details"); process.exitCode = 2');
  await put('apps/server/src/index.ts', 'image.details');
  const {code, text} = run('dev');
  assert.notEqual(code, 0);
  assert.match(text, /apps\/server\/src\/index.ts:1:7/);
  assert.match(text, /TS2339: missing details/);
  assert.match(text, /image\.details/);
  assert.doesNotMatch(text, /打包发行内容|启动本地服务|ERR_PNPM_RECURSIVE|\x1b/);
});

test('build reports warnings, verbose keeps all output and dev waits for readiness', async t => {
  const {put, run} = await workspace(t, 'console.log("compiler trace"); console.warn("warning: check settings")');
  await put('apps/server/dist/main/web.js', 'process.send({url:"http://127.0.0.1:12345",root:"/tmp/example"})');
  const {code, text} = run('dev');
  assert.equal(code, 0, text);
  assert.match(text, /check settings/);
  assert.doesNotMatch(text, /compiler trace|\x1b/);
  assert.match(text, /打包发行内容[\s\S]*http:\/\/127.0.0.1:12345[\s\S]*\/tmp\/example/);
  const verbose = run('build', '--verbose');
  assert.equal(verbose.code, 0, verbose.text);
  assert.match(verbose.text, /compiler trace/);
  assert.match(verbose.text, /distribution built/);
  assert.doesNotMatch(verbose.text, /启动本地服务/);
});

test('start skips compilation and identifies the conflicting port without claiming readiness', async t => {
  const {put, run} = await workspace(t, 'process.exitCode = 2');
  await put('apps/server/dist/main/web.js', 'throw Error("listen EADDRINUSE: address already in use 127.0.0.1:45863")');
  const {code, text} = run('start');
  assert.equal(code, 1);
  assert.match(text, /45863 已被占用/);
  assert.doesNotMatch(text, /本地访问|构建 服务端/);
});
