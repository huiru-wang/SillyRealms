import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { transform } from 'esbuild';
import { runBrowserFixture, chrome } from './browser-fixture.mjs';
import { readWorldFixture } from './fixtures/world-package.mjs';
import { startPluginDataServer } from './fixtures/plugin-data-server.mjs';

test('action suggestions follow the distribution manifest and reject the retired AgentDefinition', async () => {
  const initial = new URL('../../../data/initial/', import.meta.url);
  const manifest = JSON.parse(await readFile(new URL('manifest.json', initial), 'utf8'));
  const id = 'sillyrealms/action-suggestions';
  if (manifest.plugins.some((pkg) => pkg.id === id)) return verifyReleasedActionSuggestions();
  const bytes = await readFile(new URL('plugins/action-suggestions-1.4.1.zip', initial));
  const host = await startPluginDataServer();
  try {
    assert.throws(() => host.services.plugins.requirePlugin(id));
    assert.equal(
      host.services.plugins.components().some((pkg) => pkg.packageId === id),
      false,
    );
    assert.equal(bytes.subarray(0, 2).toString(), 'PK');
  } finally {
    await host.close();
  }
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

// Restore this release scenario together with the updated package in the plugin workstream.
async function verifyReleasedActionSuggestions() {
  assert.ok(chrome);
  const host = await startPluginDataServer();
  const id = 'sillyrealms/action-suggestions';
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
        fileURLToPath(new URL('./fixtures/action-suggestions-' + name + '.tsx', import.meta.url)),
        {
          nodePaths: [fileURLToPath(new URL('../node_modules', import.meta.url))],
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
    await run(
      'stage',
      {
        ADDRESS: JSON.stringify(address),
        PLUGIN: JSON.stringify(modules),
        INN: JSON.stringify({
          id: world.id,
          name: world.name,
          characters: world.characters,
          resources: world.resources,
        }),
      },
      '390,780',
    );
  } finally {
    await host.close();
  }
}
