import { bindSessionAccess } from '../../app/session-access.js';
import {fixtureOfficialId as official, testPluginDistribution, zipPluginFiles} from '../../testing/plugin-distribution.js';
import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../../infrastructure/database/connection.js';
import { createPluginUsecases } from './operations/index.js';
import { bindTransaction } from '../../infrastructure/database/transaction.js';
import { createPluginRoutes } from './routes.js';
import { createServices } from '../../app/services.js';

let root: string;
let db: DatabaseSync;
const thirdParty = 'acme/weather';
function start() { return createServices(db, root, undefined, testPluginDistribution()).plugins; }
function put(id: string, name: string, manifestId = id, locales?: Record<string, string>) {
  db.prepare('INSERT OR IGNORE INTO plugins(id,version) VALUES(?,?)').run(id, '1.0.0');
  const directory = join(root, 'plugins', id);
  mkdirSync(directory, {recursive: true});
  writeFileSync(join(directory, 'manifest.json'), JSON.stringify({
    specVersion: 3, id: manifestId, name, version: '1.0.0', locales,
    main: 'main.js',
  }));
  writeFileSync(join(directory, 'main.js'), 'export default {}');
}
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'sr-plugins-'));
  db = openDatabase(join(root, 'database.sqlite'));
});
afterEach(() => {
  db.close();
  rmSync(root, {recursive: true, force: true});
});

it('ignores unregistered directories and restores existing installations and opt-in after restart', async () => {
  let plugins = start();
  await plugins.initialize();
  mkdirSync(join(root, 'plugins/acme/unknown'), {recursive:true});
  put(thirdParty, 'Weather');
  plugins = start();
  await plugins.initialize();
  expect(plugins.list()).toContainEqual(expect.objectContaining({id: thirdParty, official: false, enabled: false}));
  expect(plugins.list().map(row => row.id)).not.toContain('acme/unknown');
  plugins.enable(thirdParty, true);
  plugins.setValue(thirdParty, 'units', 'metric');
  plugins = start();
  await plugins.initialize();
  expect(plugins.requirePlugin(thirdParty).enabled).toBe(true);
  expect(plugins.getValue(thirdParty, 'units')).toBe('metric');
  renameSync(join(root, 'plugins', thirdParty), join(root, 'removed'));
  await plugins.initialize();
  expect(plugins.list()).toContainEqual(expect.objectContaining({id: thirdParty, error: expect.any(String)}));
});

it('restores the official status of an installed release after restart', async () => {
  const plugins = start();
  await plugins.initialize();
  await plugins.initialize();
  expect(plugins.list().filter(row => row.id === official)).toEqual([
    expect.objectContaining({id: official, official: true, name: 'Bundled panel', enabled: true}),
  ]);
  expect(() => plugins.enable(official, false)).toThrow();
});

it('leaves a same-version workspace installation in place without granting it official status', async () => {
  put(official, 'Workspace copy');
  const plugins = start();
  await plugins.initialize();
  expect(plugins.requirePlugin(official)).toMatchObject({official:false, enabled:false, manifest:{name:'Workspace copy'}});
});

it('seeds a plugin once, upgrades newer ZIPs atomically, and skips equal and older releases', async () => {
  const catalog = testPluginDistribution();
  function release(version: string, zipVersion = version, zipId = thirdParty) {
    const readBytes = vi.fn(() => zipPluginFiles({
      'manifest.json':JSON.stringify({id:zipId, version:zipVersion, name:'Weather', specVersion:3, main:'main.js'}),
      'main.js':"export default {'plugin:installed':{async handle(api){await api.kv.set('units','metric')}}}",
    }));
    const plugins = createServices(db, root, undefined, {...catalog, plugins:[
      {id:thirdParty, version, file:'weather.zip', official:false, readBytes},
    ]}).plugins;
    return {plugins, readBytes};
  }
  const first = release('1.9.0');
  await first.plugins.initialize();
  expect(first.plugins.requirePlugin(thirdParty).enabled).toBe(true);
  expect(first.plugins.getValue(thirdParty, 'units')).toBe('metric');
  first.plugins.setValue(thirdParty, 'units', 'imperial');
  first.plugins.enable(thirdParty, false);

  const next = release('1.10.0-rc.10');
  await next.plugins.initialize();
  expect(next.plugins.requirePlugin(thirdParty)).toMatchObject({enabled:false, manifest:{version:'1.10.0-rc.10'}});
  expect(next.plugins.getValue(thirdParty, 'units')).toBe('imperial');
  for (const version of ['1.10.0-rc.10', '1.10.0-rc.10+other', '1.10.0-rc.2', '1.9.0']) {
    const skipped = release(version);
    await skipped.plugins.initialize();
    expect(skipped.readBytes).not.toHaveBeenCalled();
    expect(skipped.plugins.requirePlugin(thirdParty).manifest.version).toBe('1.10.0-rc.10');
  }
  const stable = release('1.10.0');
  await stable.plugins.initialize();
  expect(stable.plugins.requirePlugin(thirdParty).manifest.version).toBe('1.10.0');
  for (const bad of [release('2.0.0', '1.0.0'), release('2.0.0', '2.0.0', 'another/weather')]) {
    await expect(bad.plugins.initialize()).rejects.toThrow('INITIAL_DATA_ERROR');
  }
  db.exec("CREATE TRIGGER reject_upgrade BEFORE UPDATE OF version ON plugins WHEN NEW.version='2.0.0' BEGIN SELECT RAISE(ABORT,'test rollback'); END");
  await expect(release('2.0.0').plugins.initialize()).rejects.toThrow('test rollback');
  await stable.plugins.initialize();
  expect(stable.plugins.requirePlugin(thirdParty)).toMatchObject({enabled:false, manifest:{version:'1.10.0'}});
  expect(stable.plugins.getValue(thirdParty, 'units')).toBe('imperial');
});

it('isolates a mismatched manifest, retries the same directory, and skips linked namespaces', async () => {
  put(thirdParty, 'Broken package', official);
  put('acme/example', 'Example');
  symlinkSync(join(root, 'plugins', 'acme'), join(root, 'plugins', 'alias'), 'dir');
  const plugins = start();
  await plugins.initialize();
  expect(plugins.list().map(row => row.id).sort()).toEqual(['acme/example', thirdParty, official]);
  expect(plugins.list()).toContainEqual(expect.objectContaining({id: thirdParty, error: expect.any(String)}));
  put(thirdParty, 'Weather');
  await plugins.retry(thirdParty);
  expect(plugins.requirePlugin(thirdParty).enabled).toBe(false);
});

it('finishes installation only after its scoped KV is ready, then preserves edits across restarts', async () => {
  db.prepare("INSERT INTO plugins(id,version,settings_json) VALUES(?,'1.0.0',json_object('installedHookPending',1))").run(thirdParty);
  const dir = join(root, 'plugins', thirdParty);
  mkdirSync(join(dir, 'config'), {recursive: true});
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify({
    specVersion: 3, id: thirdParty, name: 'Weather', version: '1.0.0', main: 'main.js',
  }));
  writeFileSync(join(dir, 'config/defaults.json'), '{"units":"metric"}');
  const source = `import defaults from './config/defaults.json';
    export default {'plugin:installed': {async handle(api) {
      if (Object.keys(api).join() !== 'kv') throw Error('unexpected installation API');
      await api.kv.set('units', defaults.units);
      await api.kv.set('summary', await api.kv.get('units'));
      FINISH
    }}};`;
  writeFileSync(join(dir, 'main.js'), source.replace('FINISH', "throw Error('setup failed');"));
  const plugins = start();
  await plugins.initialize();
  await expect(plugins.retry(thirdParty)).rejects.toThrow('setup failed');
  expect(plugins.list()).toContainEqual(expect.objectContaining({id: thirdParty, error: expect.stringContaining('setup failed')}));
  expect(() => plugins.requirePlugin(thirdParty)).toThrow();
  expect(plugins.getValue(thirdParty, 'units')).toBeUndefined();
  expect(db.prepare("SELECT json_extract(settings_json,'$.installedHookPending') AS pending FROM plugins WHERE id=?").get(thirdParty)?.pending).toBe(1);

  writeFileSync(join(dir, 'main.js'), source.replace('FINISH', ''));
  await plugins.initialize();
  expect(plugins.getValue(thirdParty, 'units')).toBeUndefined();
  expect(() => plugins.requirePlugin(thirdParty)).toThrow();
  const retry = plugins.retry(thirdParty);
  await expect(plugins.retry(thirdParty)).rejects.toThrow('PLUGIN_INSTALL_CONFLICT');
  await retry;
  expect(plugins.requirePlugin(thirdParty).enabled).toBe(false);
  expect(plugins.getValue(thirdParty, 'summary')).toBe('metric');
  expect(db.prepare("SELECT revision FROM plugin_kv WHERE plugin_id=? AND key='units'").get(thirdParty)?.revision).toBe(1);
  plugins.setValue(thirdParty, 'units', 'imperial');
  plugins.enable(thirdParty, true);
  const reopened = start();
  await reopened.initialize();
  expect(reopened.requirePlugin(thirdParty).enabled).toBe(true);
  expect(reopened.getValue(thirdParty, 'units')).toBe('imperial');
});

it('reads locale files on the first catalog request and caches each package until reloaded', async () => {
  put(thirdParty, 'Weather', thirdParty, { en: 'en.json', ja: 'ja.json' });
  const dir = join(root, 'plugins', thirdParty);
  const services = createServices(db, root);
  const plugins = services.plugins;
  const routes = createPluginRoutes(plugins, createPluginUsecases(services, bindTransaction(db)), { requireSession: bindSessionAccess(services.sessions) });
  async function catalog() {
    const response = await routes.request('/');
    expect(response.status).toBe(200);
    return (await response.json()).data.items;
  }
  const warnings = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    await plugins.initialize();
    expect(plugins.requirePlugin(thirdParty).manifest.name).toBe('Weather');
    expect(warnings).not.toHaveBeenCalled();
    writeFileSync(join(dir, 'en.json'), JSON.stringify({name: 'Forecast', description: 10}));
    writeFileSync(join(dir, 'ja.json'), 'invalid JSON');
    const first = await catalog();
    expect(first).toContainEqual(expect.objectContaining({
      id: thirdParty, name: 'Weather', translations: {en: {name: 'Forecast'}},
    }));
    expect(warnings).toHaveBeenCalledTimes(1);
    writeFileSync(join(dir, 'en.json'), JSON.stringify({name: 'Weather report'}));
    writeFileSync(join(dir, 'ja.json'), JSON.stringify({name: '  ', description: '天気予報'}));
    expect(await catalog()).toEqual(first);
    expect(warnings).toHaveBeenCalledTimes(1);
    await plugins.initialize();
    expect(await catalog()).toContainEqual(expect.objectContaining({
      id: thirdParty, translations: {en: {name: 'Weather report'}, ja: {description: '天気予報'}},
    }));
  } finally {
    warnings.mockRestore();
  }
});

it('skips missing and invalid locale paths without disabling the plugin', async () => {
  put(thirdParty, 'Weather', thirdParty, {en: 'missing.json', ja: '../wrong.json'});
  const plugins = start();
  const warnings = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    await plugins.initialize();
    expect(warnings).not.toHaveBeenCalled();
    expect(plugins.list()).toContainEqual(expect.objectContaining({id: thirdParty, name: 'Weather', translations: {}}));
    expect(warnings).toHaveBeenCalledTimes(2);
    plugins.enable(thirdParty, true);
    expect(plugins.requirePlugin(thirdParty).enabled).toBe(true);
  } finally {
    warnings.mockRestore();
  }
});
