// Run in the selected Electron binary, directly against staged or packaged resources.
// Resolving the actual service entry catches missing Pi provider files without opening a port.
const { join, resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const { readFile } = require('node:fs/promises');

if (!process.versions.electron) {
  const { mkdtempSync, rmSync } = require('node:fs');
  const { spawnSync } = require('node:child_process');
  const profile = mkdtempSync(join(require('node:os').tmpdir(), 'sr-electron-probe-'));
  try {
    const result = spawnSync(require('electron'), [__filename, resolve(process.argv[2] ?? join(__dirname, '../build/content')), profile], { stdio: 'inherit' });
    if (result.error) throw result.error;
    process.exitCode = result.status ?? 1;
  } finally {
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
} else if (process.parentPort) {
  process.parentPort.once('message', async ({ data: content }) => {
    const runtime = join(content, 'runtime');
    try {
      await import(pathToFileURL(join(runtime, 'service.mjs')).href);
      const { builtinModels } = await import(pathToFileURL(join(runtime, 'node_modules/@earendil-works/pi-ai/dist/providers/all.js')).href);
      const count = builtinModels().getAllModels().length;
      if (!count) throw Error('Missing Pi models');
      const db = new (require('node:sqlite').DatabaseSync)(':memory:');
      db.exec('CREATE TABLE probe (id INTEGER PRIMARY KEY)');
      db.close();
      const resources = join(content, 'data', 'initial');
      const manifest = JSON.parse(await readFile(join(resources, 'manifest.json')));
      for (const group of ['worlds', 'presets']) {
        for (const { file } of manifest[group]) await readFile(join(resources, group, file));
      }
      for (const file of ['dist/index.html', 'dist-preview/frame.html', 'dist-preview/world-component.html']) {
        await readFile(join(content, file));
      }
      console.log('Electron utility process verified', { arch: process.arch, node: process.versions.node, models: count });
      process.exit(0);
    } catch (error) { console.error(error); process.exit(1); }
  });
} else {
  const { app, utilityProcess } = require('electron');
  app.setPath('userData', process.argv[3]);
  app.whenReady().then(() => {
    const child = utilityProcess.fork(__filename, [], { stdio: 'inherit' });
    const deadline = setTimeout(() => { child.kill(); app.exit(1); }, 30000);
    child.once('exit', code => { clearTimeout(deadline); app.exit(code === 0 ? 0 : 1); });
    child.once('spawn', () => child.postMessage(resolve(process.argv[2] ?? join(__dirname, '../build/content'))));
  });
}
