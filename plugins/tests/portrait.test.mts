import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '../../apps/server/src/infrastructure/database/connection.ts';
import { bindTransaction } from '../../apps/server/src/infrastructure/database/transaction.ts';
import { createServices } from '../../apps/server/src/app/services.ts';
import { createApp } from '../../apps/server/src/app/create-app.ts';
import { createUsecases } from '../../apps/server/src/app/usecases.ts';
import { EventHub } from '../../apps/server/src/infrastructure/events/event-hub.ts';


const root = new URL('../../', import.meta.url);
const id = 'sillyrealms/character-sprite';

test('character-sprite manual installation and confirmed reinstall preserve existing Run data', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sr-portrait-test-'));
  const db = openDatabase(':memory:');
  try {
    const services = createServices(db, dir);
    const plugins = services.plugins;
    await plugins.initialize();
    const events = new EventHub();
    const usecases = createUsecases({services, events, transaction: bindTransaction(db)});
    const app = createApp({services, events, usecases});
    async function upload(confirmation?: string) {
      const name = 'character-sprite-1.5.1.zip';
      const bytes = readFileSync(new URL('resource/plugins/' + name, root));
      const body = new FormData();
      body.set('file', new Blob([new Uint8Array(bytes)]), name);
      if (confirmation) body.set('confirmation', confirmation);
      return app.request('/api/v1/plugins/install', {method:'POST', body});
    }
    assert.equal((await upload()).status,201);
    assert.equal(plugins.requirePlugin(id).enabled, true);
    const catalogue = await (await app.request('/api/v1/plugins/stage-components')).json();
    const pkg = catalogue.data.plugins.find((item: {packageId:string}) => item.packageId === id);
    assert.deepEqual(pkg.extensions.map(entry => entry.slot), ['composer.button', 'floating']);
    const saved = {spriteIds:['keeper:cooking']};
    await usecases.initialize();
    const { item, opening } = usecases.createSession({ worldId:'sr-world-xiaofanguan', openingId:'morning-service',
      userCharacterId:'keeper', runtimeConfig:{narrativePresetId:'sr-default-preset'} });
    db.prepare("INSERT INTO plugin_run_data(session_id,run_id,plugin_id,data_version,data_json,created_at) VALUES(?,?,?,1,?,1)").run(item.id, opening.runId, id, JSON.stringify(saved));
    const overwrite = await upload();
    assert.equal(overwrite.status, 409);
    const {data: confirmation} = await overwrite.json();
    const installed = await upload(confirmation.token);
    assert.equal(installed.status, 200, await installed.text());
    assert.deepEqual(plugins.runRecord(id, item.id, opening.runId)?.data, saved);
  } finally {
    db.close();
    rmSync(dir, {recursive:true,force:true});
  }
});
