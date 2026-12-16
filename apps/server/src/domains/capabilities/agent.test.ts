import { replayAssistant } from '../../shared/transcript.js';
import type { StateDefinition } from '@sillyrealms/sdk/state-validation';
import { createSessionEventsResponse } from '../../infrastructure/events/session-events.js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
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
import { narrativePreset, promptNode, worldPublication } from '../../testing/fixtures.js';
import { memoryCredentials } from '../../testing/credentials.js';
import { fixtureOfficialId, testPluginDistribution } from '../../testing/plugin-distribution.js';

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'sr-agent-'));
  const db = openDatabase(':memory:');
  const faux = fauxProvider({tokenSize:{min:1,max:1}});
  const registry = createModels();
  registry.setProvider(faux.provider);
  const services = createServices(db, dir, memoryCredentials(), testPluginDistribution(), registry);
  await services.plugins.initialize();
  const model = faux.getModel();
  for (const id of ['default','override']) {
    const credentialRef = services.credentials.referenceFor(id);
    services.models.create({id,name:id, providerId:model.provider,modelId:model.id,credentialRef});
    await services.credentials.set(credentialRef,'fixture');
  }
  services.presets.create({...narrativePreset(),id:'story'});
  services.worlds.create({id:'world',name:'World',specVersion:'0.8',publication:worldPublication(),
    characters:[{id:'p',name:'Player',user_selectable:true}],openings:[{id:'start',name:'Start',content:'Opening'}]});
  services.sessions.create({id:'s',worldId:'world',userCharacterId:'p',runtimeConfig:{apiModelConfigId:'default',narrativePresetId:'story'}});
  services.sessions.createOpening('s','opening',{id:'opening-entry',parentId:null,timestamp:1,
    payload:{message:replayAssistant('There is a locked door.',1)}});
  const hub = new EventHub(), events:SessionEvent[] = [];
  hub.subscribe('s', event=>events.push(event));
  const usecases = createUsecases({services, events:hub, transaction:bindTransaction(db)});
  const app = createApp({services,events:hub,usecases});
  const binding = {kind:'plugin',packageId:fixtureOfficialId,componentId:'Panel',
    instance:services.plugins.requireStagePlugin(fixtureOfficialId).instance};
  const request = (overrides:object = {}, signal?:AbortSignal) => app.request('/api/v1/capabilities/agent',{
    method:'POST',headers:{'Content-Type':'application/json'},signal,
    body:JSON.stringify({sessionId:'s',binding,context:{kind:'session',input:'Suggest a move.'},options:{maxOutputTokens:64},...overrides}),
  });
  return {app, services, events, hub, faux, request, binding, submit: (text: string) => usecases.narrative.submit('s', text), close:async()=>{await app.shutdown(); db.close();rmSync(dir,{recursive:true,force:true});}};
}

let fixture:Awaited<ReturnType<typeof setup>>;
beforeEach(async()=>{fixture=await setup();});
afterEach(async()=>{vi.unstubAllEnvs(); vi.restoreAllMocks(); await fixture.close();});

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
  const response = await request({trace, context:{kind:'session',input:'Suggest a move for <%- user.name %>.'}});
  expect(response.status).toBe(200);
  const {data} = await response.json();
  expect(data).toMatchObject({text:'查后门。',model:{modelConfigId:'default'},effective:{maxOutputTokens:64},
    finishReason:'stop',usage:{recordedRequestCount:1}});
  expect(data).not.toHaveProperty('source');
  expect(JSON.stringify(visible)).toContain('There is a locked door.');
  expect(JSON.stringify(visible)).toContain('Suggest a move for Player.');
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

it('replays saved material for session capabilities and reserves new keyword matches for narrative sends', async () => {
  const { app, services, request, faux, hub } = fixture;
  services.worlds.update('world', {
    characters: [
      { id: 'p', name: 'Player', user_selectable: true },
      { id: 'guide', name: 'Guide', prompt: 'The guide carries a compass.', load: { mode: 'on_mention', keywords: ['bridge'] } },
    ],
    lorebook: { entries: [
      { id: 'gate', title: 'Gate', prompt: 'The gate opens at dawn.', load: { mode: 'on_mention', keywords: ['door'] } },
      { id: 'town', title: 'Town', prompt: 'The town is on the coast.', load: { mode: 'always' } },
    ] },
  });
  const preset = services.presets.require('story');
  promptNode(preset.config.nodes, 'worldInfo').prompt = '<%- lorebook.entries[0].prompt %>';
  services.presets.update('story', { config: preset.config });
  const permit = services.cache.acquireRun({ sessionId: 's', worldId: 'world', runId: 'earlier' });
  try {
    services.sessions.createRun(permit, 'Examine the door.');
    services.sessions.appendMaterials(permit, [{ kind: 'lorebook', id: 'map', text: 'A map hangs here.' }]);
    services.sessions.settleRun(permit, null, null);
  } finally { services.cache.releaseRun(permit); }

  const transcripts: string[] = [];
  faux.setResponses([1, 2].map(() => context => {
    transcripts.push(JSON.stringify(context.messages));
    return fauxAssistantMessage('OK');
  }));
  const history = services.sessions.getHistory('s');
  const input = 'Find the bridge.';
  expect((await request({ context: { kind: 'session', input, activeMaterial: true } })).status).toBe(400);
  expect((await request({ context: { kind: 'session', input } })).status).toBe(200);
  expect(transcripts[0]).toContain(input);
  expect(transcripts[0]).toContain('Examine the door.');
  expect(transcripts[0]).toContain('The town is on the coast.');
  expect(transcripts[0]!.split('A map hangs here.')).toHaveLength(2);
  expect(transcripts[0]).not.toContain('The gate opens at dawn.');
  expect(transcripts[0]).not.toContain('The guide carries a compass.');
  expect(services.sessions.getHistory('s')).toEqual(history);

  const completed = new Promise<string>(resolve => {
    const off = hub.subscribe('s', event => {
      if (event.event === 'run.completed' || event.event === 'run.stopped') { off(); resolve(event.event); }
    });
  });
  const sent = await app.request('/api/v1/sessions/s/narrative/runs', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ input: { text: input } }),
  });
  expect(sent.status).toBe(202);
  expect(await completed).toBe('run.completed');
  expect(transcripts[1]).toContain('The gate opens at dawn.');
  expect(transcripts[1]).toContain('The guide carries a compass.');
});

it.each([
  { kind: 'session', input: '<%- missing %>' },
  { kind: 'messages', messages: [{ role: 'user', content: '<%- missing %>' }] },
])('rejects an invalid $kind template before calling the model', async context => {
  const { request, faux, services } = fixture;
  const history = services.sessions.getHistory('s');
  const response = await request({ context });
  expect((await response.json()).errorCode).toBe('INVALID_NARRATIVE_TEMPLATE');
  expect(faux.state.callCount).toBe(0);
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
      context:{kind:'messages',systemPrompt:'<%- user.name %>',messages:[
        {role:'assistant',content:'<%- user.id %>'},{role:'user',content:'<%%- example %> <%- user.name %>'}]}});
    expect(await response.json()).toMatchObject({data:{text:'short',finishReason:'length',model:{modelConfigId:'override'}}});
    expect(messages).toMatchObject([{role:'system',content:'Player'},
      {role:'assistant',content:[{type:'text',text:'p'}]},{role:'user',content:'<%- example %> Player'}]);
    expect(fixture.events[0]?.event).toBe('sr.run.created');
  } finally {services.cache.releaseRun(permit);}
});

it('rejects invalid bindings/options before admission and stops unsolicited tool calls without a second request',async()=>{
  const {request,binding,faux,events} = fixture;
  for (const invalid of [{...binding,instance:'expired'}, {...binding,componentId:'missing'}]) {
    const response = await request({binding:invalid});
    expect(response.status).toBe(409);
    expect((await response.json()).errorCode).toBe('STAGE_PLUGIN_UNAVAILABLE');
  }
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

it.each(['world', 'plugin', 'system'] as const)('logs the bound %s caller, actual request and verbatim agent output', async kind => {
  vi.stubEnv('SERVER_DEBUG', 'true');
  const output = vi.spyOn(console, 'info').mockImplementation(() => {});
  const { faux, request, binding } = fixture;
  const raw = '  {"text":"100%"}\n\n**原文**  \n';
  let actualMessages: unknown;
  faux.setResponses([context => {
    actualMessages = structuredClone(context.messages);
    return fauxAssistantMessage(raw, { stopReason: 'length' });
  }]);
  const caller = kind === 'world' ? {kind, worldId:'world', componentId:'ScenePanel'} : kind === 'plugin' ? binding : {kind};
  const trace = {commandId:'suggest', commandExecutionId:'d3a8b7e0-66b6-40e8-a4b5-3d84aafa5206'};
  const {data} = await (await request({binding:caller, trace})).json();
  const lines = output.mock.calls.map(([line]) => line);
  const card = lines.join('\n');
  expect(data.text).toBe(raw);
  expect(lines).toContain('[agent output]\n' + raw);
  expect(card).toContain('invocationId=' + data.invocationId);
  expect(card).toContain('caller=' + kind);
  expect(card).toContain(kind === 'world' ? 'worldId=world' : kind === 'plugin' ? 'pluginId=' + fixtureOfficialId : 'ownerId=sr');
  if ('componentId' in caller) expect(card).toContain('componentId=' + caller.componentId);
  expect(card).toContain('commandExecutionId=' + trace.commandExecutionId);
  expect(card).toContain('[completed]  finishReason=length');
  expect(card).toContain('[usage]');
  const block = card.match(/^│ \[\n([\s\S]*?)\n│ \]$/m);
  expect(JSON.parse('[' + block![1]!.replace(/^│ /gm, '') + ']')).toEqual(actualMessages);
});

it('closes rejected and stopped debug cards without changing HTTP or SSE outcomes', async () => {
  vi.stubEnv('SERVER_DEBUG', 'true');
  const output = vi.spyOn(console, 'info').mockImplementation(() => {});
  const {request, faux, events} = fixture;
  const rejected = await request({modelConfigId:'removed'});
  const rejectedCode = (await rejected.json()).errorCode;
  expect(events).toEqual([]);
  expect(faux.state.callCount).toBe(0);
  faux.setResponses([fauxAssistantMessage('', {stopReason:'error', errorMessage:'context_length_exceeded'})]);
  const stopped = await request();
  expect((await stopped.json()).errorCode).toBe('PROVIDER_CONTEXT_WINDOW_EXCEEDED');
  const cards = output.mock.calls.flat().join('\n').split('╭─ capability').slice(1);
  expect(cards).toHaveLength(2);
  expect(cards[0]).toContain('[rejected]  code=' + rejectedCode);
  expect(cards[0]).not.toContain('[model request]');
  expect(cards[1]).toContain('[stopped]  code=PROVIDER_CONTEXT_WINDOW_EXCEEDED');
  expect(cards[1]).not.toContain('[rejected]');
  expect(cards[1]).toMatch(/╰─ \d+ms$/);
});

it('keeps model results intact with debug disabled or a failing terminal', async () => {
  const output = vi.spyOn(console, 'info').mockImplementation(() => { throw Error('terminal unavailable'); });
  vi.stubEnv('SERVER_DEBUG', 'false');
  fixture.faux.setResponses([fauxAssistantMessage('one'), fauxAssistantMessage('two')]);
  expect((await (await fixture.request()).json()).data.text).toBe('one');
  expect(output).not.toHaveBeenCalled();
  vi.stubEnv('SERVER_DEBUG', 'true');
  expect((await (await fixture.request()).json()).data.text).toBe('two');
  expect(output).toHaveBeenCalled();
});

function configureRunState() {
  const fields: StateDefinition[] = [
    { id: 'coins', type: 'number', value: 0, min: 0, max: 10, description: 'Coins', rules: { coins: 'Only after payment.' } },
    { id: 'bag', type: 'json', value: { slots: [['key']] }, description: 'Bag' },
  ];
  fixture.services.worlds.update('world', {
    lorebook: { entries: [{ id: 'secret', title: 'Secret', prompt: 'MATERIAL_SENTINEL', load: { mode: 'on_mention', keywords: ['afternoon'] } }] },
    stateDefinition: { run: fields },
  });
  fixture.services.sessions.setRunState('s', 'opening', fields.map(({id, value}) => ({id, value})));
}

it('updates only the settled run, skips bad items, and lets the next narrative run start during the call', async () => {
  configureRunState();
  const f = fixture;
  let resumeUpdate!: () => void, resumeNext!: () => void, markStarted!: () => void;
  const gate = new Promise<void>(resolve => { resumeUpdate = resolve; });
  const nextGate = new Promise<void>(resolve => { resumeNext = resolve; });
  const started = new Promise<void>(resolve => { markStarted = resolve; });
  let updatePrompt = '', history = '';
  try {
    f.faux.setResponses([fauxAssistantMessage('It is afternoon. A coin was paid.'),
      async context => {
        updatePrompt = JSON.stringify(context.messages.at(-1)?.content);
        history = JSON.stringify(context.messages.slice(0, -1));
        markStarted();
        await gate;
        return fauxAssistantMessage(JSON.stringify([
          { path: 'coins', value: 19 }, { path: 'coins', value: '3' }, { path: 'coins', value: 3, reason: '' },
          { path: 'bag.slots[0][7]', value: 'absent' }, { path: 'bag.slots[0][0]', value: 'map' },
          { path: 'unknown', value: true }, { path: 'coins', value: 7 },
        ]));
      }, async () => { await nextGate; return fauxAssistantMessage('The next turn.'); }, fauxAssistantMessage('[]')]);
    const off = f.hub.subscribeByName('run.state_update.requested', () => {
      off();
      f.services.sessions.setRunState('s', 'opening', [{ id: 'coins', value: 2 }, { id: 'bag', value: { slots: [['key']] } }]);
    });
    const first = await f.submit('Pay at the inn.');
    await started;
    expect(f.services.sessions.getRun('s', first.runId).status).toBe('completed');
    expect(history).toContain('Pay at the inn.');
    expect(history).toContain('It is afternoon.');
    expect(history).not.toContain('MATERIAL_SENTINEL');
    expect(updatePrompt).toContain('Previous run state:');
    expect(updatePrompt).toContain('value: 2');
    expect(updatePrompt).toContain('min: 0');
    expect(updatePrompt).toContain('Only after payment.');
    const next = await f.submit('Leave the inn.');
    resumeUpdate();
    await vi.waitFor(() => expect(f.events.filter(e => e.event === 'state.changed')).toHaveLength(2));
    expect(f.services.sessions.getRunState('s', first.runId)).toEqual([{ id: 'coins', value: 3 }, { id: 'bag', value: { slots: [['map']] } }]);
    expect(f.services.sessions.getRun('s', next.runId).status).toBe('running');
    expect(f.services.sessions.getRunState('s', next.runId)?.[0]).toEqual({ id: 'coins', value: 0 });
    resumeNext();
    await vi.waitFor(() => expect(f.events.filter(e => e.event === 'sr.run.completed')).toHaveLength(2));
    expect(f.events.filter(e => e.event === 'state.changed').map(e => e.data)).toEqual([
      { scope: 'run', runId: first.runId, path: 'coins', value: 3 },
      { scope: 'run', runId: first.runId, path: 'bag.slots[0][0]', value: 'map' },
    ]);
    expect(f.events.filter(e => e.event === 'sr.run.usage')).toHaveLength(2);
    expect(f.services.sessions.getHistory('s').some(e => JSON.stringify(e.payload).includes('Previous run state:'))).toBe(false);
  } finally { resumeNext(); resumeUpdate(); }
});

it.each(['[]', '[{"path":"coins","value":0}]', '{"updates":[]}', 'unfinished'])(
  'preserves state and narrative completion for %s', async output => {
    configureRunState();
    const f = fixture;
    f.faux.setResponses([fauxAssistantMessage('Afternoon.'), fauxAssistantMessage(output)]);
    const turn = await f.submit('Wait.');
    await vi.waitFor(() => expect(f.events.some(e => e.event === 'sr.run.completed')).toBe(true));
    expect(f.services.sessions.getRun('s', turn.runId).status).toBe('completed');
    expect(f.services.sessions.getRunState('s', turn.runId)).toEqual(f.services.sessions.getRunState('s', 'opening'));
    expect(f.events.filter(e => e.event === 'state.changed')).toEqual([]);
  });

it('skips the model when the world has no run state and excludes the scheduling event from SSE', async () => {
  const f = fixture;
  f.faux.setResponses([fauxAssistantMessage('Evening.')]);
  await f.submit('Wait.');
  await vi.waitFor(() => expect(f.events.some(e => e.event === 'run.state_update.requested')).toBe(true));
  expect(f.faux.state.callCount).toBe(1);
  expect(f.events.some(e => e.event.startsWith('sr.run.'))).toBe(false);
  const reader = createSessionEventsResponse(f.hub, 'other', new AbortController().signal).body!.getReader();
  try {
    await reader.read();
    f.hub.publish('other', { event: 'run.state_update.requested', data: {} });
    f.hub.publish('other', { event: 'state.changed', data: { runId: 'r' } });
    expect(new TextDecoder().decode((await reader.read()).value)).toContain('event: state.changed');
  } finally { await reader.cancel(); }
});
