import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import yaml from 'js-yaml';
import { webOrigin, stageOrigin } from '../src/config.ts';
import { stageExports, stagePackage } from '../../../packages/sr-ui-compiler/src/stage-package.ts';

const desktop = fileURLToPath(new URL('../', import.meta.url));
const root = resolve(desktop, '../..');
const output = join(desktop, 'build');
const app = join(output, 'app');
const content = join(output, 'content');
const runtime = join(content, 'runtime');

function pnpm(args, cwd, env = process.env) {
  execFileSync(process.execPath, [process.env.npm_execpath, ...args], { cwd, stdio: 'inherit', env });
}
async function json(file) { return JSON.parse(await readFile(file, 'utf8')); }
async function copy(source, target) {
  await mkdir(dirname(target), { recursive: true });
  await copyFile(source, target);
}
await rm(app, { recursive: true, force: true });
await rm(content, { recursive: true, force: true });
await mkdir(runtime, { recursive: true });
await mkdir(app, { recursive: true });
pnpm(['--filter', '@sillyrealms/web', 'build'], root, { ...process.env,
  VITE_SR_DESKTOP: 'true', VITE_WEB_ORIGIN: webOrigin, VITE_WORLD_PREVIEW_ORIGIN: stageOrigin, SR_WEB_BUILD_ROOT: content,
});

// Materialize only the Server's locked external production dependencies in a portable,
// hoisted tree. Pi uses dynamic imports and JSON manifests relative to its own modules.
const lock = yaml.load(await readFile(join(root, 'pnpm-lock.yaml'), 'utf8'));
const dependencies = Object.fromEntries(Object.entries(lock.importers['apps/server'].dependencies)
  .filter(([, entry]) => !entry.specifier.startsWith('workspace:')));
lock.importers = { '.': { dependencies } };
await writeFile(join(runtime, 'pnpm-lock.yaml'), yaml.dump(lock));
await writeFile(join(runtime, 'package.json'), JSON.stringify({ name: 'sr-runtime', private: true, type: 'module',
  dependencies: Object.fromEntries(Object.entries(dependencies).map(([name, entry]) => [name, entry.specifier])) }));
pnpm(['install', '--ignore-workspace', '--frozen-lockfile', '--prod', '--offline', '--ignore-scripts',
  '--config.node-linker=hoisted'], runtime);
for (const name of ['pnpm-lock.yaml', 'node_modules/.bin', 'node_modules/.modules.yaml', 'node_modules/.pnpm']) {
  await rm(join(runtime, name), { recursive: true, force: true });
}
const settings = { bundle: true, platform: 'node', target: 'node24', logLevel: 'warning' };
await build({ ...settings, entryPoints: [join(desktop, 'src/main.ts')], format: 'cjs', external: ['electron'],
  outfile: join(app, 'main.cjs') });
await build({ ...settings, entryPoints: [join(desktop, 'src/service.ts')], format: 'esm',
  external: Object.keys(dependencies), outfile: join(runtime, 'service.mjs') });
// The template worker runs in its own thread, outside the service bundle.
await build({ ...settings, entryPoints: [join(root, 'apps/server/src/infrastructure/template-runtime/worker.mjs')],
  format: 'esm', external: Object.keys(dependencies), outfile: join(runtime, 'worker.mjs') });
// A CJS bootstrap also keeps the library's standalone CLI guard distinct from this entry.
await writeFile(join(runtime, 'service.cjs'), "void import('./service.mjs');\n");
const metadata = await json(join(desktop, 'package.json'));
await writeFile(join(app, 'package.json'), JSON.stringify({ name: 'sillyrealms-desktop',
  productName: 'SillyRealms', version: metadata.version, description: metadata.description, author: 'SillyRealms', main: 'main.cjs' }));

const initial = join(root, 'data/initial');
const target = join(content, 'data/initial');
const manifest = await json(join(initial, 'manifest.json'));
await copy(join(initial, 'manifest.json'), join(target, 'manifest.json'));
for (const group of ['worlds', 'presets']) {
  for (const { file } of manifest[group]) {
    if (!file || /[/\\:\x00]/.test(file) || file === '..') throw Error('Invalid initial resource: ' + file);
    await copy(join(initial, group, file), join(target, group, file));
  }
}
for (const name of stageExports) {
  const file = join('data/components', stagePackage, name + '.tsx');
  await copy(join(root, file), join(content, file));
}
// Exercise imports in the staged runtime without starting services or calling a provider.
execFileSync(process.execPath, ['--input-type=module', '-e',
  "import {builtinModels} from '@earendil-works/pi-ai/providers/all'; import {DatabaseSync} from 'node:sqlite'; if (!builtinModels().getAllModels().length) process.exit(1); new DatabaseSync(':memory:').close()"], { cwd: runtime, stdio: 'inherit' });
console.log('Desktop app staged in', output);
