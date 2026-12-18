import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { transform } from 'esbuild';
import { runBrowserFixture, chrome } from '../../../../apps/web/tests/browser-fixture.mjs';
import { readWorldFixture } from '../../../../apps/web/tests/fixtures/world-package.mjs';
import { startPluginDataServer } from '../../../../apps/web/tests/fixtures/plugin-data-server.mjs';

const initial = new URL('../../../../data/initial/', import.meta.url);
const id = 'sillyrealms/action-suggestions';

test('the retired package with a legacy AgentDefinition is rejected', async () => {
  const bytes = await readFile(new URL('plugins/action-suggestions-1.4.1.zip', initial));
  await assert.rejects(
    startPluginDataServer({
      plugins: [
        {
          id,
          version: '1.4.1',
          file: 'action-suggestions-1.4.1.zip',
          readBytes: async () => bytes,
        },
      ],
    }),
    /INITIAL_DATA_ERROR.*Invalid AgentDefinition/,
  );
});

test('the installed package supports settings, manual suggestions and composer predictions', async () => {
  assert.ok(chrome);
  const host = await startPluginDataServer();
  const address = { scope: 'settings', scopeId: '', key: 'promptTemplate' };
  try {
    const plugins = host.services.plugins;
    const priorInstance = plugins.requirePlugin(id).instance;
    plugins.enable(id, false);
    const disabled = await fetch(
      host.origin + '/api/v1/plugins/' + id + '/data/get?sessionId=s&instance=' + priorInstance,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(address),
      },
    );
    assert.equal(disabled.status, 409);
    assert.equal((await disabled.json()).errorCode, 'STAGE_PLUGIN_UNAVAILABLE');
    plugins.setData(id, { ...address, value: '旧正文' });
    async function compile(items, prefix) {
      const code = {},
        pluginOwners = {};
      for (const item of items) {
        const key = prefix + item.id;
        code[key] = (await transform(item.component, { loader: 'tsx', format: 'cjs', jsx: 'automatic' })).code;
        pluginOwners[key] = id;
      }
      return { code, pluginOwners, errors: {} };
    }
    const run = (name, define, size) =>
      runBrowserFixture(
        fileURLToPath(new URL('../fixtures/action-suggestions-' + name + '.tsx', import.meta.url)),
        {
          nodePaths: [fileURLToPath(new URL('../../../../apps/web/node_modules', import.meta.url))],
          loader: { '.css': 'css', '.module.css': 'local-css' },
          define: { 'import.meta.env': '{}', ...define },
        },
        size,
        { serveFixture: host.serveFixture },
      );
    await run(
      'setting',
      { SETTING: JSON.stringify(await compile(plugins.setting(id), '')), ADDRESS: JSON.stringify(address) },
      '375,760',
    );
    assert.deepEqual(
      host.db
        .prepare('SELECT plugin_id,scope,scope_id,key,value_json FROM plugin_data')
        .all()
        .map((row) => ({ ...row })),
      [
        {
          plugin_id: id,
          scope: 'settings',
          scope_id: '',
          key: 'promptTemplate',
          value_json: JSON.stringify('A{{args}}B{{args}}'),
        },
      ],
    );
    plugins.enable(id, true);
    const pkg = plugins.components().find((p) => p.packageId === id);
    const modules = {
      ...(await compile(pkg.items, id + '/')),
      instances: { [id]: pkg.instance },
      extensions: pkg.extensions.map((e) => ({ ...e, owner: id, module: id + '/' + e.component })),
    };
    const { world } = await readWorldFixture('sr-world-xiaofanguan');
    const stage = {
      ADDRESS: JSON.stringify(address),
      PLUGIN: JSON.stringify(modules),
      INN: JSON.stringify({
        id: world.id,
        name: world.name,
        characters: world.characters,
        resources: world.resources,
      }),
    };
    await run('stage', {...stage, CUSTOM:'false'}, '390,780');
    await run('stage', {...stage, CUSTOM:'true'}, '1280,900');
  } finally {
    await host.close();
  }
});

test('initial installation, reinitialization and upgrades preserve settings and opt-out', async () => {
  const host = await startPluginDataServer();
  try {
    const plugins = host.services.plugins;
    const first = plugins.requirePlugin(id);
    assert.equal(first.manifest.version, '1.5.0');
    assert.equal(first.enabled, true);
    assert.equal(first.official, false);
    assert.equal(first.manifest.agents?.length ?? 0, 0);
    const address = {scope:'settings', scopeId:'', key:'composerPredictions'};
    const value = {enabled:true, prompt:'自定义预测'};
    plugins.setData(id, {...address, value});
    plugins.enable(id, false);
    const path = join(host.root,'plugins',id,'manifest.json');
    // Model an older registered package in the disposable workspace only.
    const manifest = JSON.parse(await readFile(path,'utf8'));
    async function installed(version) {
      await writeFile(path, JSON.stringify({...manifest, version, name:'Local copy'}));
      host.db.prepare('UPDATE plugins SET version=? WHERE id=?').run(version,id);
      await plugins.initialize();
      assert.equal(plugins.requirePlugin(id).enabled,false);
      assert.deepEqual(plugins.getData(id,address).item.value,value);
      return plugins.requirePlugin(id).manifest;
    }
    const upgraded = await installed('1.4.1');
    assert.equal(upgraded.version,manifest.version);
    assert.equal(upgraded.name,manifest.name);
    assert.equal((await installed('1.5.0')).name,'Local copy');
    assert.equal((await installed('1.6.0')).version,'1.6.0');
    plugins.enable(id,true);
    await plugins.initialize();
    const registered = plugins.components().filter(p=>p.packageId===id);
    assert.equal(registered.length,1);
    assert.deepEqual(registered[0].extensions.map(slot=>slot.slot),['story.after','floating']);
  } finally {
    await host.close();
  }
});
