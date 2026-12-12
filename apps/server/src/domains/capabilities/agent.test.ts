import { afterEach, beforeEach, expect, it } from 'vitest';
import { createModels, fauxProvider, fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-ai';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createServices } from '../../app/services.js';
import { createUsecases } from '../../app/usecases.js';
import { createApp } from '../../app/create-app.js';
import { EventHub, type SessionEvent } from '../../infrastructure/events/event-hub.js';
import { bindTransaction } from '../../infrastructure/database/transaction.js';
import { openDatabase } from '../../infrastructure/database/connection.js';
import { narrativePreset, worldPublication } from '../../testing/fixtures.js';
import { memoryCredentials } from '../../testing/credentials.js';
import { fixtureOfficialId, testPluginDistribution } from '../../testing/plugin-distribution.js';

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'sr-agent-'));
  const db = openDatabase(':memory:');
  const services = createServices(db, dir, memoryCredentials(), testPluginDistribution());
  await services.plugins.initialize();
  const faux = fauxProvider({tokenSize:{min:1,max:1}});
  const registry = createModels();
  registry.setProvider(faux.provider);
  const model = faux.getModel();
  for (const id of ['default','override']) {
    const credentialRef = services.credentials.referenceFor(id);
    services.models.create({id,name:id, providerId:model.provider,modelId:model.id,credentialRef});
    await services.credentials.set(credentialRef,'fixture');
  }
  services.presets.create({...narrativePreset(),id:'story'});
  services.worlds.create({id:'world',name:'World',specVersion:'0.7',publication:worldPublication(),
    characters:[{id:'p',name:'Player',user_selectable:true}],openings:[{id:'start',name:'Start',content:'Opening'}]});
  services.sessions.create({id:'s',worldId:'world',userCharacterId:'p',runtimeConfig:{apiModelConfigId:'default',narrativePresetId:'story'}});
  services.sessions.createOpening('s','opening',{id:'opening-entry',parentId:null,timestamp:1,
    payload:{message:{role:'assistant',content:'There is a locked door.',timestamp:1}}});
  const hub = new EventHub(), events:SessionEvent[] = [];
  hub.subscribe('s', event=>events.push(event));
  const usecases = createUsecases({services, events:hub, transaction:bindTransaction(db), registry});
  const app = createApp({services,events:hub,usecases});
  const binding = {kind:'plugin',packageId:fixtureOfficialId,componentId:'Panel',
    instance:services.plugins.requireStagePlugin(fixtureOfficialId).instance};
  const request = (overrides:object = {}, signal?:AbortSignal) => app.request('/api/v1/capabilities/agent',{
    method:'POST',headers:{'Content-Type':'application/json'},signal,
    body:JSON.stringify({sessionId:'s',binding,context:{kind:'session',input:'Suggest a move.'},options:{maxOutputTokens:64},...overrides}),
  });
  return {app, services, events, hub, faux, request, binding, close:async()=>{await app.shutdown(); db.close();rmSync(dir,{recursive:true,force:true});}};
}

let fixture:Awaited<ReturnType<typeof setup>>;
beforeEach(async()=>{fixture=await setup();});
afterEach(async()=>{await fixture.close();});

it('runs a bound plugin against the session with no tools, emits sequenced text, and leaves history intact', async()=>{
  const {faux,events,request,services} = fixture;
  const history = services.sessions.getHistory('s');
  let visible:unknown;
  faux.setResponses([(context,options)=>{
    expect(context.messages.flatMap(message => message.role === 'system' ? message.toolsAdded ?? [] : [])).toEqual([]);
    visible = {messages:context.messages.map(m=>m.content),maxTokens:options?.maxTokens};
    return fauxAssistantMessage('查后门。');
  }]);
  const trace = {commandId:'suggest',commandExecutionId:'d3a8b7e0-66b6-40e8-a4b5-3d84aafa5206'};
  const response = await request({trace});
  expect(response.status).toBe(200);
  const {data} = await response.json();
  expect(data).toMatchObject({text:'查后门。',model:{modelConfigId:'default'},effective:{maxOutputTokens:64},
    finishReason:'stop',usage:{recordedRequestCount:1}});
  expect(data).not.toHaveProperty('source');
  expect(JSON.stringify(visible)).toContain('There is a locked door.');
  expect(JSON.stringify(visible)).toContain('Suggest a move.');
  expect(JSON.stringify(visible)).not.toContain('read_materials');
  expect(visible).toMatchObject({maxTokens:64});
  expect(events[0]?.event).toBe(fixtureOfficialId+'.run.created');
  expect(events.slice(-2).map(e=>e.event)).toEqual([fixtureOfficialId+'.run.usage', fixtureOfficialId+'.run.completed']);
  let text = '';
  for(const [index,event] of events.entries()) {
    expect(event.data).toMatchObject({seq:index+1, invocationId:data.invocationId,action:'capabilities.runAgent',contextKind:'session',
      caller:{kind:'plugin',ownerId:fixtureOfficialId,componentId:'Panel',...trace}});
    if(event.event.endsWith('.delta')) {expect(event.data.offset).toBe(text.length);text+=event.data.text;}
  }
  expect(text).toBe(data.text);
  expect(services.sessions.getHistory('s')).toEqual(history);
});

it('only the explicit messages are sent, even during a formal run, using the selected override', async()=>{
  const {request, faux,services} = fixture;
  const permit = services.cache.acquireRun({sessionId:'s',worldId:'world',runId:'busy'});
  try {
    expect((await request()).status).toBe(409);
    let messages:unknown;
    faux.setResponses([context=>{messages=context.messages;return fauxAssistantMessage('short',{stopReason:'length'});}]);
    const response = await request({binding:{kind:'system'},modelConfigId:'override',
      context:{kind:'messages',systemPrompt:'<%- user.name %>',messages:[{role:'user',content:'polish'}]}});
    expect(await response.json()).toMatchObject({data:{text:'short',finishReason:'length',model:{modelConfigId:'override'}}});
    expect(messages).toMatchObject([{role:'system',content:'<%- user.name %>'},{role:'user',content:'polish'}]);
    expect(fixture.events[0]?.event).toBe('sr.run.created');
  } finally {services.cache.releaseRun(permit);}
});

it('rejects invalid bindings/options before admission and stops unsolicited tool calls without a second request',async()=>{
  const {request,binding,faux,events} = fixture;
  expect((await request({binding:{...binding,instance:'expired'}})).ok).toBe(false);
  expect((await request({modelConfigId:'removed'})).ok).toBe(false);
  expect((await request({tools:[]})).ok).toBe(false);
  expect(events).toEqual([]);
  faux.setResponses([fauxAssistantMessage(fauxToolCall('read_materials',{}),{stopReason:'toolUse'})]);
  expect((await (await request()).json()).errorCode).toBe('MODEL_OUTPUT_INVALID');
  expect(faux.state.callCount).toBe(1);
  expect(events.at(-1)).toMatchObject({event:fixtureOfficialId+'.run.stopped',data:{code:'MODEL_OUTPUT_INVALID'}});
});

it('keeps concurrent invocations and their selected connections independent', async () => {
  const {services, request, faux, events} = fixture;
  let markStarted!: () => void, release!: () => void;
  const started = new Promise<void>(resolve => { markStarted = resolve; });
  const paused = new Promise<void>(resolve => { release = resolve; });
  faux.setResponses([
    async () => { markStarted(); await paused; return fauxAssistantMessage('one'); },
    fauxAssistantMessage('two'),
  ]);
  const first = request();
  try {
    await started;
    services.sessions.update('s', {runtimeConfig:{apiModelConfigId:'override'}});
    const second = await (await request()).json();
    expect(second.data).toMatchObject({text:'two',model:{modelConfigId:'override'}});
    release();
    const original = await (await first).json();
    expect(original.data).toMatchObject({text:'one',model:{modelConfigId:'default'}});
    expect(original.data.invocationId).not.toBe(second.data.invocationId);
    for (const id of [original.data.invocationId, second.data.invocationId]) {
      const phases = events.filter(e => e.data.invocationId === id);
      expect(phases.map(e => e.data.seq)).toEqual(phases.map((_, index) => index + 1));
      expect(phases.at(-1)?.event).toBe(fixtureOfficialId+'.run.completed');
    }
  } finally { release(); await first; }
});

it('reports provider overflow without retries or changes to history', async () => {
  const {request, faux, services, events} = fixture;
  const history = services.sessions.getHistory('s');
  faux.setResponses([fauxAssistantMessage('', {stopReason:'error',errorMessage:'context_length_exceeded'})]);
  expect((await (await request()).json()).errorCode).toBe('PROVIDER_CONTEXT_WINDOW_EXCEEDED');
  expect(faux.state.callCount).toBe(1);
  expect(services.sessions.getHistory('s')).toEqual(history);
  expect(events.at(-1)?.event).toBe(fixtureOfficialId+'.run.stopped');
});

it('reports usage and a single stopped event if the caller aborts after admission',async()=>{
  const controller = new AbortController();
  fixture.hub.subscribe('s', e=>{if (e.event.endsWith('.created')) controller.abort();});
  expect((await (await fixture.request({},controller.signal)).json()).errorCode).toBe('RUN_STOPPED');
  expect(fixture.events.map(e=>e.event)).toEqual(['created','usage','stopped'].map(s=>fixtureOfficialId+'.run.'+s));
  expect(fixture.events[1]?.data.usage).toMatchObject({recordedRequestCount:0});
});


it('streams the same invocation on the session SSE and delivers usage/stopped on a server timeout', async()=>{
  const {app,request,binding,faux} = fixture;
  const response = await app.request('/api/v1/sessions/s/events');
  expect(response.headers.get('content-type')).toContain('text/event-stream');
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  try {
    expect(decoder.decode((await reader.read()).value)).toBe(': connected\n\n');
    faux.setResponses([async (_context, options)=>{
      await new Promise<void>(resolve => {
        if (options?.signal?.aborted) resolve();
        else options?.signal?.addEventListener('abort',()=>resolve(),{once:true});
      });
      return fauxAssistantMessage('late');
    }]);
    const result = await request({binding,timeoutMs:50,context:{kind:'messages',messages:[{role:'user',content:'wait'}]}});
    expect(result.status).toBe(504);
    const raw = [];
    for (const phase of ['created','usage','stopped']) {
      const frame = decoder.decode((await reader.read()).value);
      const [name,body] = frame.trimEnd().split('\n');
      expect(name).toBe('event: '+fixtureOfficialId+'.run.'+phase);
      raw.push(JSON.parse(body!.slice('data: '.length)));
    }
    expect(new Set(raw.map(data=>data.invocationId)).size).toBe(1);
    expect(raw.map(data=>data.seq)).toEqual([1,2,3]);
    expect(raw[2]).toMatchObject({stop_reason:'timeout',code:'AGENT_TIMEOUT'});
  } finally {await reader.cancel();}
});
