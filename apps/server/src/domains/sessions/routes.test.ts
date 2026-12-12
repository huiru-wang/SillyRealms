import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createApp } from '../../app/create-app.js';
import { openDatabase } from '../../infrastructure/database/connection.js';
import { bindTransaction } from '../../infrastructure/database/transaction.js';
import { EventHub } from '../../infrastructure/events/event-hub.js';
import { createServices } from '../../app/services.js';
import { memoryCredentials } from '../../testing/credentials.js';
import { createUsecases } from '../../app/usecases.js';

const post = (body: unknown): RequestInit => ({method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(body)});
const setup = () => {
  const db = openDatabase(':memory:'), path = mkdtempSync(join(tmpdir(),'sr-tts-'));
  const services = createServices(db, path, memoryCredentials()), events = new EventHub();
  const usecases = createUsecases({services, transaction: bindTransaction(db), events});
  const app = createApp({services, events, usecases});
  return {db, services, usecases, events, app, async close() { await app.shutdown(); db.close(); rmSync(path, {recursive: true, force: true}); }};
};
let env: ReturnType<typeof setup>;
beforeEach(() => { env = setup(); });
afterEach(async () => { await env.close(); });

it('rejects session speech configuration on both create and edit', async () => {
  const {services,usecases,app} = env;
  const {defaultPresetId} = await usecases.initialize();
  const {id} = services.models.create({name:'Story',providerId:'test',modelId:'story',credentialRef:'unused'});
  const input = {worldId:'sr-world-xiaofanguan', openingId:'morning-service', userCharacterId:'keeper',
    runtimeConfig:{narrativePresetId:defaultPresetId!,apiModelConfigId:id}};
  const session = usecases.createSession(input).item;
  const old = {tts:null};
  expect((await app.request('/api/v1/sessions',post({...input,runtimeConfig:{...input.runtimeConfig,...old}}))).status).toBe(400);
  expect((await app.request('/api/v1/sessions/'+session.id,{...post({runtimeConfig:old}),method:'PATCH'})).status).toBe(400);
  expect(services.sessions.require(session.id).runtimeConfig).not.toHaveProperty('tts');
});
