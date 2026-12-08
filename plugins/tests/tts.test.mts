import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, readdirSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {openDatabase} from '../../apps/server/src/infrastructure/database/connection.ts';
import {createServices} from '../../apps/server/src/app/services.ts';
import {createUsecases} from '../../apps/server/src/app/usecases.ts';
import {createApp} from '../../apps/server/src/app/create-app.ts';
import {bindTransaction} from '../../apps/server/src/infrastructure/database/transaction.ts';
import {EventHub} from '../../apps/server/src/infrastructure/events/event-hub.ts';

test('ships the editable TTS package, binds its settings and deletes one voice independently', async () => {
  const root = mkdtempSync(join(tmpdir(),'sr-tts-install-'));
  const db = openDatabase(':memory:');
  const services = createServices(db, root);
  const events = new EventHub();
  const usecases = createUsecases({services,transaction:bindTransaction(db),events});
  const app = createApp({services,events,usecases});
  try {
    const initial = JSON.parse(readFileSync(new URL('../../data/initial/manifest.json',import.meta.url),'utf8'));
    const release = initial.plugins.find((row:{id:string}) => row.id==='sillyrealms/tts');
    assert.ok(release);
    const filename = new URL('../../data/initial/plugins/'+release.file,import.meta.url);
    const form = new FormData();
    form.set('file',new Blob([new Uint8Array(readFileSync(filename))]),release.file);
    assert.equal((await app.request('/api/v1/plugins/install',{method:'POST',body:form})).status,201);
    const source = fileURLToPath(new URL('../tts/',import.meta.url));
    for (const entry of readdirSync(source,{recursive:true, withFileTypes:true})) {
      if (!entry.isFile()) continue;
      const path = join(entry.parentPath,entry.name).slice(source.length);
      assert.deepEqual(readFileSync(join(root,'plugins/sillyrealms/tts',path)),readFileSync(join(source,path)),path);
    }
    const base = '/api/v1/plugins/sillyrealms/tts';
    const setting = (await (await app.request(base+'/setting')).json()).data;
    assert.ok(setting.items.some((item:{id:string}) => item.id===setting.entry));
    const pkg = services.plugins.components().find(row => row.packageId==='sillyrealms/tts');
    assert.deepEqual(pkg?.exports,['VoiceProfiles','SpeechPlayer']);
    for (const key of ['profile.a','profile.b']) {
      assert.equal((await app.request(base+'/kv',{method:'PUT',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({key,value:{name:key, modelConfigId:'local'}})})).status,200);
    }
    assert.equal((await app.request(base+'/kv?key=profile.a',{method:'DELETE'})).status,200);
    await services.plugins.initialize();
    const rows = (await (await app.request(base+'/kv?pattern=profile.*')).json()).data.items;
    assert.deepEqual(rows.map((row:{key:string}) => row.key),['profile.b']);
  } finally {await app.shutdown();db.close();rmSync(root,{recursive:true,force:true});}
});
