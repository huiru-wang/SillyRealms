import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { memoryCredentials } from '../../testing/credentials.js';
import { createApp } from '../../app/create-app.js';
import { openDatabase } from '../../infrastructure/database/connection.js';
import { bindTransaction } from '../../infrastructure/database/transaction.js';
import { createUsecases } from '../../app/usecases.js';
import { EventHub } from '../../infrastructure/events/event-hub.js';
import { createServices, type Services } from '../../app/services.js';

let db: DatabaseSync, services: Services, app: ReturnType<typeof createApp>, dataRoot: string;
beforeEach(() => {
  db = openDatabase(':memory:');
  dataRoot = mkdtempSync(join(tmpdir(), 'sr-config-http-'));
  services = createServices(db, dataRoot, memoryCredentials());
  services.settings.ensure({ defaultPresetId: null, defaultApiModelConfigId: null });
  const events = new EventHub();
  app = createApp({ events, services, usecases: createUsecases({ services, transaction: bindTransaction(db), events }) });
});
afterEach(async () => { await app.shutdown(); db.close(); rmSync(dataRoot, { recursive: true, force: true }); });

function write(method: string, body: unknown): RequestInit {
  return { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) };
}

async function expectFailure(response: Response, status: number, errorCode?: string) {
  expect(response.status).toBe(status);
  const body = await response.json();
  expect(body).toEqual({
    success: false, errorCode: errorCode ?? expect.any(String), errorMessage: expect.any(String), data: null,
  });
  expect(body.errorMessage).not.toContain('UNIQUE constraint failed');
  expect(body.errorMessage).not.toContain('FOREIGN KEY constraint failed');
}

const base = '/api/v1/api-model-configs';
const model = {
  id: 'model', name: 'Local model', providerId: 'openrouter', modelId: 'recraft/recraft-v4.1-flash', credentialRef: 'vault:local',
};

describe('model configuration HTTP operations', () => {
  it('stores credentials privately and returns configuration status', async () => {
    const input = { name: model.name, providerId: model.providerId, modelId: model.modelId, apiKey: 'test-key' };
    const created = await app.request(base, write('POST', input));
    expect(created.status).toBe(201);
    const item = (await created.json()).data.item;
    const expected = { name: input.name, providerId: input.providerId, modelId: input.modelId, credentialStatus: 'configured', taskTags: ['text-to-image'] };
    expect(item).toMatchObject(expected);
    expect(item).not.toHaveProperty('credentialRef');
    expect(item).not.toHaveProperty('apiKey');
    const id = item.id;
    expect(item.useProxy).toBe(false);
    const fetched = await app.request(base + '/' + id);
    expect((await fetched.json()).data.item).toEqual({ ...item, thinkingLevels: [] });
    const listed = await app.request(base + '?limit=1&offset=0');
    expect((await listed.json()).data).toMatchObject({ items: [expected], hasMore: false, nextCursor: null });
    const proxy = await app.request(base + '/' + id, write('PATCH', {useProxy:true}));
    expect((await proxy.json()).data.item).toMatchObject({useProxy:true,credentialStatus:'configured'});
    const updated = await app.request(base + '/' + id, write('PATCH', { modelId: 'google/gemini-3-pro-image' }));
    expect(updated.status).toBe(200);
    expect((await updated.json()).data.item).toMatchObject({ ...expected, useProxy: true, modelId: 'google/gemini-3-pro-image', taskTags: ['text-generation', 'image-text-to-text', 'image-text-to-image'] });
    const deleted = await app.request(base + '/' + id, { method: 'DELETE' });
    expect(await deleted.json()).toEqual({ success: true, errorCode: null, errorMessage: '', data: { id } });
    await expectFailure(await app.request(base + '/' + id), 404, 'MODEL_CONFIG_NOT_FOUND');
    await expectFailure(await app.request(base + '/' + id, write('PATCH', { name: 'Missing' })), 404, 'MODEL_CONFIG_NOT_FOUND');
    await expectFailure(await app.request(base + '/' + id, { method: 'DELETE' }), 404, 'MODEL_CONFIG_NOT_FOUND');
  });

  it('rejects client credential references, invalid updates and pagination', async () => {
    await expectFailure(await app.request(base, write('POST', { ...model, apiKey: 'test-key' })), 400);
    expect(services.models.list()).toEqual([]);
    services.models.create(model);
    await expectFailure(await app.request(base + '/model', write('PATCH', { credentialRef: ' ' })), 400);
    await expectFailure(await app.request(base + '/model', write('PATCH', { apiKey: ' ' })), 400);
    await expectFailure(await app.request(base + '/model', write('PATCH', {})), 400);
    for (const query of ['?limit=abc', '?limit=1001', '?offset=-1', '?offset=0.5']) {
      await expectFailure(await app.request(base + query), 400);
    }
    expect(services.models.get('model')).toMatchObject(model);
  });

  it('keeps retired model tags on rename and rejects an unknown replacement or client-supplied tags', async () => {
    services.models.create({ ...model, modelId: 'retired', taskTags: ['text-generation'] });
    const path = base + '/model';
    const renamed = await app.request(path, write('PATCH', { name: 'Renamed' }));
    expect((await renamed.json()).data.item.taskTags).toEqual(['text-generation']);
    await expectFailure(await app.request(path, write('PATCH', { modelId: 'unknown' })), 422, 'MODEL_NOT_FOUND');
    await expectFailure(await app.request(path, write('PATCH', { taskTags: ['text-to-image'] })), 400);
    expect(services.models.require('model').modelId).toBe('retired');
  });

  it('paginates model configuration responses using an opaque cursor', async () => {
    for (const id of ['one', 'two', 'three']) services.models.create({ ...model, id, name: id });
    const first = (await (await app.request(base + '?limit=2')).json()).data;
    expect(first).toMatchObject({ hasMore: true, nextCursor: expect.any(String) });
    const second = (await (await app.request(base + '?limit=2&cursor=' + encodeURIComponent(first.nextCursor))).json()).data;
    expect(second).toMatchObject({ hasMore: false, nextCursor: null });
    expect(new Set([...first.items, ...second.items].map((item: { id: string }) => item.id))).toEqual(new Set(['one', 'two', 'three']));
    expect([...first.items, ...second.items].every(item => !Object.hasOwn(item, 'credentialRef'))).toBe(true);
    await expectFailure(await app.request(base + '?cursor=invalid'), 400, 'INVALID_REQUEST');
  });
});

it('paginates only text-capable choices and exposes just their public names and IDs', async () => {
  for (const [id,tags] of [
    ['a', ['text-to-image']], ['b', ['text-generation']], ['c', ['text-to-speech']],
    ['d', ['image-text-to-text']], ['e', []],
  ] as const) {
    services.models.create({...model, id, name:id, taskTags:[...tags]});
  }
  db.prepare("UPDATE api_model_configs SET created_at=CASE WHEN id='b' THEN 20 ELSE 10 END").run();
  const first = (await (await app.request(base+'/options/text?limit=2')).json()).data;
  expect(first.items).toEqual([{id:'b',name:'b'},{id:'e',name:'e'}]);
  const last = (await (await app.request(base+'/options/text?limit=2&cursor='+first.nextCursor)).json()).data;
  expect(last.items).toEqual([{id:'d',name:'d'}]);
});

it('aggregates media candidates, saves a TTS config, filters its purpose and rejects a chat probe', async () => {
  const providers = (await (await app.request('/api/v1/providers/models')).json()).data.items;
  expect(providers.find((p:{providerId:string})=>p.providerId==='minimax-cn').models).toEqual(expect.arrayContaining([
    expect.objectContaining({modelId:'MiniMax-H3-Image', taskTags:['text-to-image','image-text-to-image']}),
    expect.objectContaining({modelId:'speech-2.8-hd', taskTags:['text-to-speech']}),
  ]));
  const saved = await app.request(base,write('POST',{name:'Speech',providerId:'xiaomi',modelId:'mimo-v2.5-tts',apiKey:'test'}));
  expect(saved.status).toBe(201);
  const item = (await saved.json()).data.item;
  expect((await (await app.request(base+'?task=text-to-speech')).json()).data.items).toEqual([item]);
  expect((await (await app.request(base+'/options/text')).json()).data.items).toEqual([]);
  await expectFailure(await app.request(base+'/'+item.id+'/test',{method:'POST'}),422,'MODEL_CAPABILITY_UNSUPPORTED');
});

it('protects a default chat config during a change of model and credential', async () => {
  const saved = await app.request(base,write('POST',{name:'Chat',providerId:'deepseek',modelId:'deepseek-flash',apiKey:'initial-test-key'}));
  const {id} = (await saved.json()).data.item;
  services.settings.update({defaultApiModelConfigId:id});
  const changed = await app.request(base+'/'+id,write('PATCH',{providerId:'xiaomi',modelId:'mimo-v2.5-tts',apiKey:'replacement-test-key'}));
  await expectFailure(changed,409,'REFERENCE_CONFLICT');
  const current = services.models.require(id);
  expect(current.modelId).toBe('deepseek-flash');
  expect(await services.credentials.get(current.credentialRef)).toBe('initial-test-key');
});
