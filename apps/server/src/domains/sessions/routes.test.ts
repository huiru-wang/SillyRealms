import { testPluginDistribution } from '../../testing/plugin-distribution.js';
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
  const services = createServices(db, path, memoryCredentials(),testPluginDistribution()), events = new EventHub();
  const usecases = createUsecases({services, transaction: bindTransaction(db), events});
  const app = createApp({services, events, usecases});
  return {db, services, usecases, events, app, async close() { await app.shutdown(); db.close(); rmSync(path, {recursive: true, force: true}); }};
};
let env: ReturnType<typeof setup>;
beforeEach(() => { env = setup(); });
afterEach(async () => { await env.close(); });

it('rejects session speech configuration on both create and edit', async () => {
  const {services,usecases,app} = env;
  await usecases.initialize();
  const {id} = services.models.create({name:'Story',providerId:'test',modelId:'story',credentialRef:'unused'});
  const input = {worldId:'sr-world-xiaofanguan', openingId:'morning-service', userCharacterId:'keeper',
    runtimeConfig:{agentId:'narrative',apiModelConfigId:id}};
  const session = usecases.createSession(input).item;
  const old = {tts:null};
  expect((await app.request('/api/v1/sessions',post({...input,runtimeConfig:{...input.runtimeConfig,...old}}))).status).toBe(400);
  expect((await app.request('/api/v1/sessions/'+session.id,{...post({runtimeConfig:old}),method:'PATCH'})).status).toBe(400);
  expect(services.sessions.require(session.id).runtimeConfig).not.toHaveProperty('tts');
});

it('persists per-session depth, restores legacy defaults and rejects a stale model binding', async () => {
  const {services,usecases,app,db,events} = env;
  await usecases.initialize();
  const chat = services.registry.getModels().find(m=>services.catalog.thinkingLevels(m.provider,m.id).includes('high'))!;
  const config = {name:'Narrator',providerId:chat.provider,modelId:chat.id,credentialRef:'unused'};
  const first = services.models.create(config), second = services.models.create(config);
  const initial = {worldId:'sr-world-xiaofanguan',openingId:'morning-service',userCharacterId:'keeper',
    runtimeConfig:{agentId:'narrative',apiModelConfigId:first.id}};
  const session = usecases.createSession(initial).item, other = usecases.createSession(initial).item;
  const url = '/api/v1/sessions/'+session.id;
  const edit = (value:unknown) => app.request(url,{...post(value),method:'PATCH'});
  const writeLevel = (level:string|null) => edit({expectedModelConfigId:first.id,runtimeConfig:{thinkingLevel:level}});
  db.prepare("UPDATE sessions SET runtime_config=json_remove(runtime_config,'$.thinking_level') WHERE id=?").run(session.id);
  expect((await (await app.request(url)).json()).data.item.runtimeConfig.thinkingLevel).toBeNull();
  const committed: unknown[] = [];
  const unsubscribe = events.subscribe(session.id,event=>{
    if(event.event==='session.configuration.updated') committed.push(services.sessions.require(session.id).runtimeConfig.thinkingLevel);
  });
  expect((await writeLevel('high')).status).toBe(200);
  unsubscribe();
  expect(committed).toEqual(['high']);
  expect(services.sessions.require(other.id).runtimeConfig.thinkingLevel).toBeNull();
  expect((await edit({runtimeConfig:{apiModelConfigId:first.id}})).status).toBe(200);
  expect((await edit({title:'Keep level'})).status).toBe(200);
  expect((await (await app.request(url)).json()).data.item.runtimeConfig.thinkingLevel).toBe('high');
  expect((await edit({runtimeConfig:{thinkingLevel:null}})).status).toBe(400);
  expect((await writeLevel(null)).status).toBe(200);
  expect((await writeLevel('high')).status).toBe(200);
  expect((await edit({runtimeConfig:{apiModelConfigId:second.id}})).status).toBe(200);
  expect((await writeLevel('high')).status).toBe(409);
  expect(services.sessions.require(session.id).runtimeConfig).toMatchObject({apiModelConfigId:second.id,thinkingLevel:null});
  const retired=services.models.create({...config,modelId:'not-in-catalog'});
  await edit({runtimeConfig:{apiModelConfigId:retired.id}});
  expect((await edit({expectedModelConfigId:retired.id,runtimeConfig:{thinkingLevel:'high'}})).status).toBe(422);
});
