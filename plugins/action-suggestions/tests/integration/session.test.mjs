import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import generationTools from '../../components/generation.js';

const server = createRequire(new URL('../../../../apps/server/package.json', import.meta.url));
const {register} = server('tsx/esm/api');
const {import: loadModule} = register({namespace:'action-suggestions'});
const load = path => loadModule(path, server.resolve('./package.json'));
const {openDatabase} = await load('./src/infrastructure/database/connection.ts');
const {bindTransaction} = await load('./src/infrastructure/database/transaction.ts');
const {createServices} = await load('./src/app/services.ts');
const {createUsecases} = await load('./src/app/usecases.ts');
const {createApp} = await load('./src/app/create-app.ts');
const {memoryCredentials} = await load('./src/testing/credentials.ts');
const {EventHub} = await load('./src/infrastructure/events/event-hub.ts');
const {createModels,fauxAssistantMessage,fauxProvider,getCurrentTools} = await load('@earendil-works/pi-ai');
const {ComponentScopes} = await load('../web/src/stage-host/component-scopes.ts');
const {sessionOperations} = await load('../web/src/stage-host/commands.ts');
const {readSessionEvents} = await load('../web/src/transport/session-events.ts');
const {createBindings} = await load('../../packages/sr-sdk/src/stage/capabilities.ts');

test('bound plugin calls reuse main history without delaying or writing a turn', {timeout:15000}, async () => {
  const root = await mkdtemp(join(tmpdir(),'sr-suggestions-'));
  const db = openDatabase(':memory:');
  const provider = fauxProvider();
  const models = createModels();
  models.setProvider(provider.provider);
  const services = createServices(db,root,memoryCredentials(),undefined,models);
  const events = new EventHub();
  const usecases = createUsecases({services,transaction:bindTransaction(db),events});
  const app = createApp({services,events,usecases});
  const lifetime = new AbortController();
  const started = Promise.withResolvers();
  const resume = Promise.withResolvers();
  try {
    await usecases.initialize();
    const model = provider.getModel();
    const credentialRef = services.credentials.referenceFor('test');
    await services.credentials.set(credentialRef,'fixture');
    services.models.create({id:'test',providerId:model.provider,modelId:model.id,name:'Story',credentialRef});
    async function request(path, options = {}, onEvent) {
      const response = await app.request('/api/'+path,{
        ...options, headers:{'content-type':'application/json', ...(onEvent && {accept:'text/event-stream'})},
      });
      let result;
      if (onEvent) {
        assert.match(response.headers.get('content-type'), /^text\/event-stream/);
        await readSessionEvents(response.body, frame => {
          if (frame.event === 'result' || frame.event === 'error') result = frame.data;
          else onEvent(frame);
        });
      } else result = await response.json();
      assert.equal(result.success,true,JSON.stringify(result));
      return result.data;
    }
    const worldId = 'sr-world-xiaofanguan';
    const {item} = await request('v1/sessions', {method:'POST', body:JSON.stringify({
      worldId,openingId:'morning-service',userCharacterId:'keeper',
      runtimeConfig:{agentId:'narrative',apiModelConfigId:'test'},
    })});
    const pluginId = 'sillyrealms/action-suggestions';
    const pkg = services.plugins.components().find(p=>p.packageId===pluginId);
    assert.deepEqual(pkg.exports,['ActionSuggestions','ComposerPredictions']);
    const scopes = new ComponentScopes(worldId,lifetime.signal);
    const tokens = scopes.bind({
      code:Object.fromEntries(pkg.items.map(c=>[c.id,c.component])), errors:{},
      pluginOwners:Object.fromEntries(pkg.items.map(c=>[c.id,pluginId])),instances:{[pluginId]:pkg.instance},
    });
    const ops = sessionOperations(item.id,worldId,request,scopes);
    const bound = id => createBindings((method,data,signal,accepted,event) =>
      ops.dispatch(method,data,signal ?? lifetime.signal,accepted,event),tokens[id]).agent;
    const manual = bound('ActionSuggestions'), auto = bound('ComposerPredictions');
    const {generate,suggestions,prediction} = generationTools();
    const main = {sessionId:item.id,threadId:'main'};
    const seen = [];
    events.subscribe(item.id,e=>seen.push(e));
    const prompts = [];
    const capture = ctx => prompts.push({
      messages:ctx.messages.map(({role,content})=>({role,content})), tools:getCurrentTools(ctx.messages),
    });
    provider.setResponses([
      ctx => {capture(ctx); return fauxAssistantMessage('掌柜拿来菜单。');},
      ctx => {capture(ctx); return fauxAssistantMessage('["翻开菜单。"]');},
      async ctx => {capture(ctx); started.resolve(); await resume.promise; return fauxAssistantMessage('我读菜单。');},
      fauxAssistantMessage('客人走进门。'),
    ]);
    const turn = await manual.run({threadId:'main',input:'开门。'});
    assert.equal(turn.status,'completed');
    const changes = () => db.prepare('SELECT total_changes() AS n').get().n;
    const before = changes(), count = seen.length;
    const agentId = item.runtimeConfig.agentId;
    const text = await generate(manual,agentId,'生成建议',512,lifetime.signal);
    assert.deepEqual(suggestions(text,'invalid'),['翻开菜单。']);
    const late = generate(auto,agentId,'预测输入',256,lifetime.signal);
    await Promise.race([started.promise, late.then(()=>assert.fail('prediction did not pause'))]);
    assert.equal(changes(),before);
    assert.equal(seen.length,count);
    for (const prompt of prompts.slice(1)) {
      assert.deepEqual(prompt.messages.slice(0,prompts[0].messages.length),prompts[0].messages);
      assert.deepEqual(prompt.tools,prompts[0].tools);
      assert.ok(JSON.stringify(prompt.messages).includes('掌柜拿来菜单。'));
    }
    const next = await manual.run({threadId:'main',input:'迎客。'});
    assert.equal(next.status,'completed');
    const written = changes(), published = seen.length;
    resume.resolve();
    assert.equal(prediction(await late),'我读菜单。');
    assert.equal(changes(),written);
    assert.equal(seen.length,published);
    assert.deepEqual(seen.filter(e=>e.event==='run.created').map(e=>e.data.runId),[turn.runId,next.runId]);
    assert.equal(services.threads.listRuns(main).items.length,3);
    assert.equal(provider.state.callCount,4);
  } finally {
    resume.resolve();
    lifetime.abort();
    await app.shutdown();
    db.close();
    await rm(root,{recursive:true,force:true});
  }
});
