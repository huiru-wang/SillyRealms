import { execFileSync } from 'node:child_process';
import { cp, copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import yaml from 'js-yaml';
import { webOrigin, stageOrigin } from './runtime-origins.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
function pnpm(args, cwd, env = process.env) {
  execFileSync(process.execPath, [process.env.npm_execpath, ...args], { cwd, stdio: 'inherit', env });
}
async function json(file) { return JSON.parse(await readFile(file, 'utf8')); }
async function copy(source, target) {
  await mkdir(dirname(target), { recursive: true });
  await copyFile(source, target);
}

export async function bundleRuntime({content, entry, target}) {
  const runtime = join(content, 'runtime');
  await rm(content, { recursive: true, force: true });
  await mkdir(runtime, { recursive: true });
  pnpm(['--filter', '@sillyrealms/web', 'build'], root, { ...process.env,
    VITE_SR_DESKTOP: target === 'desktop' ? 'true' : 'false', VITE_SR_ANDROID: target === 'android' ? 'true' : 'false', VITE_WEB_ORIGIN: webOrigin, VITE_WORLD_PREVIEW_ORIGIN: stageOrigin, SR_WEB_BUILD_ROOT: content,
  });

  // Materialize only the Server's locked external production dependencies in a portable,
  // hoisted tree. Pi uses dynamic imports and JSON manifests relative to its own modules.
  const lock = yaml.load(await readFile(join(root, 'pnpm-lock.yaml'), 'utf8'));
  const dependencies = Object.fromEntries(Object.entries(lock.importers['apps/server'].dependencies)
    .filter(([, entry]) => !entry.specifier.startsWith('workspace:')));
  // Preserve the native Node entry points of the Markdown stylesheet parser and its plugins.
  for (const name of ['postcss', 'postcss-selector-parser', 'postcss-value-parser']) {
    dependencies[name] = lock.importers['packages/sr-sdk'].dependencies[name];
  }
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
  await build({ ...settings, entryPoints: [entry], format: 'esm',
    external: Object.keys(dependencies), outfile: join(runtime, 'service.mjs') });
  // The template worker runs in its own thread, outside the service bundle.
  await build({ ...settings, entryPoints: [join(root, 'apps/server/src/infrastructure/template-runtime/worker.mjs')],
    format: 'esm', external: Object.keys(dependencies), outfile: join(runtime, 'worker.mjs') });
  await build({ ...settings, entryPoints: [join(root, 'apps/server/src/infrastructure/plugin-runtime/plugin-worker.mjs')],
    format:'esm', external:Object.keys(dependencies), outfile:join(runtime,'plugin-worker.mjs') });
  // A CJS bootstrap also keeps the library's standalone CLI guard distinct from this entry.
  await writeFile(join(runtime, 'service.cjs'), "void import('./service.mjs');\n");
  const initial = join(root, 'data/initial');
  const initialOutput = join(content, 'data/initial');
  const manifest = await json(join(initial, 'manifest.json'));
  await copy(join(initial, 'manifest.json'), join(initialOutput, 'manifest.json'));
  for (const group of ['worlds', 'presets']) {
    for (const { file } of manifest[group]) {
      if (!file || /[/\\:\x00]/.test(file) || file === '..') throw Error('Invalid initial resource: ' + file);
      await copy(join(initial, group, file), join(initialOutput, group, file));
    }
  }
  for (const entry of manifest.plugins ?? []) {
    const id = typeof entry === 'string' ? entry : entry.id;
    if (!/^[a-z0-9][\w-]*\/[a-z0-9][\w-]*$/.test(id)) throw Error('Invalid plugin ID');
    await cp(join(root, 'data/plugins', id), join(content, 'data/plugins', id), {recursive:true});
  }
  for (const id of manifest.interfaceThemes ?? []) {
    if (!/^[a-z][a-z0-9-]{0,63}$/.test(id)) throw Error('Invalid basic theme ID');
    for (const name of ['manifest.json','theme.css']) {
      const file = join('interface-themes', id, name);
      await copy(join(initial, file), join(initialOutput, file));
    }
  }

  // Exercise imports in the staged runtime without starting services or calling a provider.
  execFileSync(process.execPath, ['--input-type=module', '-e',
    "import {parse} from 'postcss'; parse('p{line-height:1.8}'); import {builtinModels} from '@earendil-works/pi-ai/providers/all'; import {DatabaseSync} from 'node:sqlite'; if (!builtinModels().getAllModels().length) process.exit(1); new DatabaseSync(':memory:').close()"], { cwd: runtime, stdio: 'inherit' });
}
