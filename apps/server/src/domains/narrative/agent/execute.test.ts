import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createServices } from '../../../app/services.js';
import { createUsecases } from '../../../app/usecases.js';
import { memoryCredentials } from '../../../testing/credentials.js';
import { narrativePreset, worldPublication } from '../../../testing/fixtures.js';
import { storedMetrics } from '../../../testing/run-fixtures.js';
import { openDatabase } from '../../../infrastructure/database/connection.js';
import { bindTransaction } from '../../../infrastructure/database/transaction.js';
import { EventHub, type SessionEvent } from '../../../infrastructure/events/event-hub.js';
import * as templateRuntime from '../../../infrastructure/template-runtime/index.js';
import { createScriptedProvider } from '../../../infrastructure/pi/testing/provider.js';

let provider: ReturnType<typeof createScriptedProvider>;
let services: ReturnType<typeof createServices>;
let db: ReturnType<typeof openDatabase>, directory: string, narrative: ReturnType<typeof createUsecases>['narrative'];
let events: EventHub, seen: SessionEvent[];

beforeEach(async () => {
  provider = createScriptedProvider();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  db = openDatabase(':memory:');
  directory = mkdtempSync(join(tmpdir(), 'sr-pi-agent-'));
  services = createServices(db, directory, memoryCredentials());
  const credentialRef = services.credentials.referenceFor('connection');
  await services.credentials.set(credentialRef, 'fixture-key');
  services.models.create({ id: 'connection', name: 'Test', providerId: 'test', modelId: 'story', credentialRef });
  const preset = narrativePreset();
  preset.config.nodes.push({ id: 'tail', kind: 'custom', name: 'Tail', role: 'system', enabled: true, prompt: 'Stay in character' });
  services.presets.create({ ...preset, id: 'preset' });
  services.worlds.create({ id: 'world', name: 'World', specVersion: '0.7', publication: worldPublication(),
    characters: [{ id: 'player', name: 'Player', user_selectable: true }],
    lorebook: { entries: [{ id: 'tower', title: 'Tower', load: { mode: 'on_demand', description: 'Consult for lighthouse history' }, prompt: 'Beacon' }] },
    openings: [{ id: 'start', name: 'Start', content: 'Opening' }] });
  services.sessions.create({ id: 's', worldId: 'world', userCharacterId: 'player',
    runtimeConfig: { narrativePresetId: 'preset', apiModelConfigId: 'connection' } });
  events = new EventHub();
  seen = [];
  events.subscribe('s', event => seen.push(event));
  narrative = assemble();
});

function assemble() {
  return createUsecases({ services, transaction: bindTransaction(db), events,
    piModels: provider.models }).narrative;
}

afterEach(async () => {
  await narrative.shutdown();
  db.close();
  rmSync(directory, { recursive: true, force: true });
  vi.restoreAllMocks();
});
function terminal() {
  return new Promise<SessionEvent>(resolve => {
    const unsubscribe = events.subscribe('s', event => {
      if (event.event === 'run.completed' || event.event === 'run.stopped') {
        unsubscribe();
        resolve(event);
      }
    });
  });
}
const send = () => narrative.submit({ sessionId: 's', input: { text: 'Hello' }, expectedTipEntryId: null });

it('commits both visible responses and feeds a retrieved material to the next native turn', async () => {
  provider.next(output => output.requestTool('Opening the log.'));
  provider.next(output => output.finish('Beacon'));
  const end = terminal();
  const receipt = send();
  expect((await end).event).toBe('run.completed');
  const rows = narrative.get('s',receipt.runId).messages;
  expect(rows.map(row => row.content)).toEqual(['Hello','Opening the log.','Beacon']);
  expect(new Set(rows.map(row => row.id)).size).toBe(3);
  expect(provider.calls[1]?.messages.slice(-2)).toEqual([
    ['assistant', [{type:'text', text:'Opening the log.'}]],
    ['user', '【世界书 · Tower】\nBeacon'],
  ]);
  expect(storedMetrics(db,receipt.runId).main?.requests).toHaveLength(2);
  expect(seen.filter(e => e.event === 'run.tool').map(e=>e.data.active)).toEqual([true,false]);
  expect(receipt).not.toHaveProperty('assistantEntryId');
});

it('prints three real Pi requests and both tool argument/result pairs inside one card', async () => {
  provider.next(output => output.requestTool('Consulting the log.', ['tower','missing']));
  provider.next(output => output.requestTool('', ['tower']));
  provider.next(output => output.finish('The beacon is lit.'));
  const done = terminal();
  send();
  expect((await done).event).toBe('run.completed');
  const cards = vi.mocked(console.log).mock.calls;
  expect(cards).toHaveLength(1);
  const card = cards[0]![0] as string;
  const sections = card.split(/^├─ /mu);
  expect(sections).toHaveLength(4);
  expect(sections[0]).toContain('Hello');
  expect(sections[1]).toMatch(/第 1 轮.*assistant.reply.*Consulting the log.*tool.call.*read_materials.*"ids":\["tower","missing"\].*tool.result.*Beacon.*unavailable/su);
  expect(sections[2]).toMatch(/第 2 轮.*tool.call.*"ids":\["tower"\].*tool.result.*Beacon/su);
  expect(sections[3]).toMatch(/第 3 轮.*assistant.reply.*The beacon is lit.*run.completed.*3 轮/su);
});

it('shows rejected tool arguments and the error in the requesting round', async () => {
  provider.next(output => output.requestTool('', []));
  provider.next(output => output.finish('Continued.'));
  const done = terminal();
  send();
  expect((await done).event).toBe('run.completed');
  const cards = vi.mocked(console.log).mock.calls;
  expect(cards).toHaveLength(1);
  expect(cards[0]?.[0]).toMatch(/第 1 轮.*tool.call.*"ids":\[\].*tool.error.*read_materials.*第 2 轮.*Continued/su);
  expect(seen.filter(event => event.event === 'run.tool').map(event => event.data.active)).toEqual([true,false]);
});

it('settles stopped partial output while the provider is stalled and ignores late completion', async () => {
  let finish!: (text: string) => void;
  provider.next(output => { output.text('Part'); finish = output.finish; });
  const stopped = terminal();
  const receipt = send();
  const unsubscribe = events.subscribe('s', e => {
    if (e.event !== 'run.delta') return;
    unsubscribe();
    narrative.stop('s', receipt.runId);
  });
  expect(await stopped).toMatchObject({ event: 'run.stopped', data: { stop_reason: 'cancelled' } });
  expect(narrative.get('s', receipt.runId).messages.at(-1)).toMatchObject({ content: 'Part', status: 'partial' });
  expect(storedMetrics(db, receipt.runId).main?.requests).toMatchObject([{ usage: null }]);
  const count = seen.length;
  finish('Late');
  await new Promise(resolve => setImmediate(resolve));
  expect(seen).toHaveLength(count);
  expect(provider.calls).toHaveLength(1);
});

it('counts a provider attempt even when stopped synchronously as the request opens', async () => {
  const finished = terminal();
  const receipt = send();
  provider.next(() => {
    narrative.stop('s', receipt.runId);
    throw new Error('Provider interrupted');
  });
  expect(await finished).toMatchObject({ event: 'run.stopped', data: { stop_reason: 'cancelled' } });
  expect(storedMetrics(db, receipt.runId).main?.requests).toMatchObject([{ usage: null }]);
});

it('records a failed provider invocation once without falling back', async () => {
  const direct = vi.spyOn(provider.models.client, 'stream');
  provider.next(() => { throw new Error('Provider unavailable'); });
  const finished = terminal();
  const receipt = send();
  expect(await finished).toMatchObject({ event: 'run.stopped', data: { stop_reason: 'provider_error' } });
  expect(direct).not.toHaveBeenCalled();
  expect(provider.calls).toHaveLength(1);
  expect(storedMetrics(db, receipt.runId).main?.requests).toMatchObject([{ usage: null }]);
});

it('keeps the admitted user and records no request on credential preparation failure', async () => {
  vi.spyOn(services.credentials, 'get').mockResolvedValue(null);
  const finished = terminal();
  const receipt = send();
  expect(await finished).toMatchObject({ event: 'run.stopped', data: { stop_reason: 'credential_not_configured' } });
  expect(provider.calls).toHaveLength(0);
  expect(storedMetrics(db, receipt.runId).main).toBeNull();
  expect(narrative.get('s', receipt.runId).messages.map(item => item.content)).toEqual(['Hello']);
});

it('stops during a tool-only turn without creating an assistant entry', async () => {
  provider.next(output => output.requestTool());
  const end = terminal();
  const { runId } = send();
  events.subscribe('s', event => {
    if (event.event === 'run.tool' && event.data.active) narrative.stop('s', runId);
  });
  expect(await end).toMatchObject({ event: 'run.stopped', data: { stop_reason: 'cancelled' } });
  expect(narrative.get('s', runId).messages.map(row => row.role)).toEqual(['user']);
  expect(services.sessions.getContextActivation('s').ids?.lorebook).toEqual([]);
  expect(vi.mocked(console.log).mock.calls[0]?.[0]).toMatch(/tool.call.*tool.interrupted.*read_materials.*run.stopped.*cancelled/su);
  expect(provider.calls).toHaveLength(1);
  expect(storedMetrics(db, runId).main?.requests).toHaveLength(1);
});

it('stops the second assistant message and resumes the next run from durable public history', async () => {
  provider.next(output => output.requestTool('First.'));
  provider.next(output => output.text('Partial.'));
  const end = terminal();
  const { runId } = send();
  events.subscribe('s', event => {
    if (event.event === 'run.delta' && event.data.status === 'streaming' && event.data.runId === runId)
      narrative.stop('s', runId);
  });
  expect(await end).toMatchObject({ event: 'run.stopped', data: { stop_reason: 'cancelled' } });
  expect(narrative.get('s', runId).messages.map(row => [row.content, row.status])).toEqual([
    ['Hello', 'complete'], ['First.', 'complete'], ['Partial.', 'partial'],
  ]);
  expect(storedMetrics(db, runId).main?.requests).toHaveLength(2);
  expect(vi.mocked(console.log).mock.calls[0]?.[0]).toMatch(/第 2 轮.*assistant.partial.*Partial\..*run.stopped/su);
  provider.next(output => output.finish('Next.'));
  const next = terminal();
  narrative.submit({ sessionId: 's', expectedTipEntryId: services.sessions.require('s').tipEntryId,
    input: { text: 'Continue' } });
  expect((await next).event).toBe('run.completed');
  const messages = provider.calls.at(-1)!.messages;
  expect(messages.filter(([role]) => role === 'assistant').map(([, content]) => content)).toEqual([
    [{type:'text',text:'First.'}], [{type:'text',text:'Partial.'}],
  ]);
  expect(messages.some(([role]) => role === 'toolResult')).toBe(false);
  expect(messages.filter(([, content]) => content === 'Continue')).toHaveLength(1);
});

it('budgets the advertised material catalog before the first provider request', async () => {
  services.worlds.update('world', { lorebook: { entries: [{
    id: 'tower', prompt: 'Beacon', load: { mode: 'on_demand', description: '账'.repeat(3000) },
  }] } });
  const preset = services.presets.require('preset', 'narrative');
  services.presets.update('preset', { config: { ...preset.config,
    contextStrategy: { ...preset.config.contextStrategy, strategy: 'sliding_window', maxContextTokens: 1500, maxOutputTokens: 512 },
  } });
  const end = terminal();
  send();
  expect(await end).toMatchObject({ event: 'run.stopped', data: { stop_reason: 'context_budget_exceeded' } });
  expect(provider.calls).toHaveLength(0);
});

it('checks the accumulated transcript before opening the next provider request', async () => {
  const preset = services.presets.require('preset', 'narrative');
  services.presets.update('preset', { config: { ...preset.config,
    contextStrategy: { ...preset.config.contextStrategy, strategy: 'sliding_window', maxContextTokens: 1500, maxOutputTokens: 512 },
  } });
  const text = '记'.repeat(1600);
  provider.next(output => output.requestTool(text));
  const end = terminal();
  const { runId } = send();
  expect(await end).toMatchObject({ event: 'run.stopped', data: { stop_reason: 'context_budget_exceeded' } });
  expect(provider.calls).toHaveLength(1);
  expect(storedMetrics(db, runId).main?.requests).toHaveLength(1);
  expect(narrative.get('s', runId).messages.at(-1)).toMatchObject({ status:'complete', content:text });
});

it('charges each repeated snapshot and drops both from replay when their run is compacted', async () => {
  const body = '灯'.repeat(700);
  services.worlds.update('world', { lorebook: { entries: [
    { id:'tower', title:'Tower', prompt:body, load:{ mode:'on_demand', description:'Check the tower' } },
  ] } });
  const preset = services.presets.require('preset', 'narrative');
  services.presets.update('preset', { config: { ...preset.config,
    contextStrategy: { ...preset.config.contextStrategy, strategy:'sliding_window', maxContextTokens:1500, maxOutputTokens:512 },
  } });
  provider.next(output => output.requestTool('', ['tower','tower']));
  const end = terminal();
  const {runId} = send();
  expect(await end).toMatchObject({ event:'run.stopped',data:{stop_reason:'context_budget_exceeded'} });
  expect(provider.calls).toHaveLength(1);
  expect(services.sessions.getContextActivation('s').ids?.lorebook).toEqual(['tower']);

  provider.next(output => output.finish('Continued.'));
  const next = terminal();
  narrative.submit({sessionId:'s', expectedTipEntryId:services.sessions.require('s').tipEntryId, input:{text:'Continue'}});
  expect((await next).event).toBe('run.completed');
  expect(provider.calls[1]!.messages.filter(([role]) => role === 'user')).toEqual([['user','Continue']]);
  expect(db.prepare("SELECT count(*) AS n FROM entries WHERE run_id=? AND type='material' AND material_id='tower'").get(runId)?.n).toBe(2);
});

it('pages complete runs across gaps in global sequence and orders tied messages by entry sequence', async () => {
  services.sessions.create({ id: 'other', worldId: 'world', userCharacterId:'player',
    runtimeConfig:{narrativePresetId:'preset', apiModelConfigId:'connection'} });
  vi.spyOn(Date, 'now').mockReturnValue(1000);
  const expected: string[] = [];
  for (const sessionId of ['s','other','s','other','s','s']) {
    const done = new Promise<void>(resolve => {
      const off = events.subscribe(sessionId, event => {
        if (event.event === 'run.completed' || event.event === 'run.stopped') { off(); resolve(); }
      });
    });
    provider.next(output => output.requestTool('A'));
    provider.next(output => output.finish('B'));
    const { runId } = narrative.submit({ sessionId, expectedTipEntryId:services.sessions.require(sessionId).tipEntryId,
      input:{text:'Hello'} });
    if (sessionId === 's') expected.unshift(runId);
    await done;
  }
  const page = narrative.list('s',{ limit:2 });
  const next = narrative.list('s',{ limit:2, beforeSeq:page.nextSeq! });
  const items = [...page.items, ...next.items];
  expect(items.map(run => run.id)).toEqual(expected);
  expect(next.hasMore).toBe(false);
  for (const run of items) expect(run.messages.map(row => [row.content,row.timestamp])).toEqual([
    ['Hello',1000], ['A',1000], ['B',1000],
  ]);
});

it('advertises only readable records and marks successful batch reads once', async () => {
  const hint = (description: string, order: number) => ({mode:'on_demand', description, order});
  services.worlds.update('world', {
    characters: [{id:'player', name:'Player', user_selectable:true},
      {id:'guide', name:'Guide', load:hint('When a guide speaks', -2), prompt:'Hello <%- user.name %>!'}],
    lorebook:{entries:[
      {id:'record', title:'Log', load:hint('When checking a signature', 3), prompt:'Signed by Lin.'},
      {id:'unused', prompt:'unread private content', load:hint('When examining maps', 4)},
      {id:'blank', prompt:'<% /* no visible body */ %>', load:hint('Conditional record', 5)},
      {id:'hidden', prompt:'hidden', enabled:false, load:hint('hidden hint', 0)},
      {id:'off', prompt:'off', load:{mode:'never'}},
    ]},
  });
  const render = vi.spyOn(templateRuntime, 'renderTemplates');
  const ids = ['unknown','record','guide','hidden','record','off','player','blank'];
  provider.next(output => output.requestTool('', ids));
  provider.next(output => output.requestTool('', ['guide','record']));
  provider.next(output => output.finish('Done.'));
  const end = terminal();
  const {runId} = send();
  expect((await end).event).toBe('run.completed');
  const tools = provider.calls[0]!.tools;
  expect(tools.map(tool => tool.name)).toEqual(['read_materials']);
  const directory = tools[0]!.description;
  expect(directory).toContain('"guide"');
  expect(directory.indexOf('"guide"')).toBeLessThan(directory.indexOf('"record"'));
  expect(directory).toContain('When checking a signature');
  expect(directory).not.toMatch(/hidden hint|Signed by Lin|unread private content/);
  const book = '【世界书 · Log】\nSigned by Lin.';
  const guide = '【角色 · Guide】\nHello Player!';
  const unavailable = (id: string) => JSON.stringify({ id, status: 'unavailable' });
  expect(provider.calls[1]!.messages.slice(-ids.length)).toEqual([
    unavailable('unknown'),book,guide,unavailable('hidden'),book,unavailable('off'),unavailable('player'),unavailable('blank'),
  ].map(text => ['user',text]));
  expect(provider.calls[2]!.messages.slice(-2)).toEqual([['user',guide],['user',book]]);
  expect(provider.calls[2]!.messages.some(([role]) => role === 'assistant' || role === 'toolResult')).toBe(false);
  expect(services.sessions.getContextActivation('s').ids).toEqual({characters:['player','guide'], lorebook:['record']});
  expect(narrative.get('s',runId).messages.map(row => row.content)).toEqual(['Hello','Done.']);
  const saved = db.prepare("SELECT material_id,role,json_extract(payload,'$.text') AS text FROM entries WHERE type='material' AND run_id=? ORDER BY seq").all(runId);
  expect(saved.map(row => [row.material_id,row.role,row.text])).toEqual([
    ['record','lorebook',book],['guide','character',guide],['record','lorebook',book],
    ['guide','character',guide],['record','lorebook',book],
  ]);
  provider.next(output => output.requestTool('', ['guide']));
  provider.next(output => output.finish('Continued.'));
  const next = terminal();
  const successor = narrative.submit({ sessionId:'s', expectedTipEntryId:services.sessions.require('s').tipEntryId, input:{text:'Continue'} });
  expect((await next).event).toBe('run.completed');
  const replay = provider.calls[3]!.messages.filter(([role]) => role !== 'system');
  expect(replay).toEqual([
    ...['Hello',book,guide,book,guide,book].map(text => ['user',text]),
    ['assistant',[{type:'text',text:'Done.'}]], ['user','Continue'],
  ]);
  expect(provider.calls[4]!.messages.at(-1)).toEqual(['user',guide]);
  expect(db.prepare("SELECT material_id FROM entries WHERE run_id=? AND type='material'").all(successor.runId))
    .toEqual([{material_id:'guide'}]);
  expect(services.sessions.getContextActivation('s').ids).toEqual({characters:['player','guide'],lorebook:[]});
  const reads = render.mock.calls.filter(([request]) => request.materialOnly);
  expect(reads.map(([request]) => request.nodes.map(node => node.id))).toEqual([['lorebook.record','character.guide','lorebook.blank'],['character.guide']]);
});

it('commits initial keywords before a pure tool read, even when stopped before the next model call', async () => {
  services.worlds.update('world', { lorebook: { entries: [
    {id:'greeting', title:'Greeting', prompt:'Automatic', load:{mode:'on_mention',keywords:['Hello']}},
    {id:'tower', title:'Tower', prompt:'Beacon', load:{mode:'on_demand',description:'Check the tower'}},
  ] } });
  provider.next(output => output.requestTool());
  const end = terminal();
  const {runId} = send();
  events.subscribe('s', e => {
    if (e.event === 'run.tool' && !e.data.active) narrative.stop('s',runId);
  });
  expect(await end).toMatchObject({ event:'run.stopped',data:{stop_reason:'cancelled'} });
  expect(provider.calls).toHaveLength(1);
  expect(services.sessions.getContextActivation('s').ids?.lorebook).toEqual(['greeting','tower']);
  expect(db.prepare('SELECT type,material_id FROM entries WHERE run_id=? ORDER BY seq').all(runId)).toEqual([
    {type:'message',material_id:null},{type:'material',material_id:'greeting'},{type:'material',material_id:'tower'},
  ]);
  provider.next(output => output.finish('Continued.'));
  const next = terminal();
  narrative.submit({sessionId:'s', expectedTipEntryId:services.sessions.require('s').tipEntryId, input:{text:'Continue'}});
  expect((await next).event).toBe('run.completed');
  expect(provider.calls[1]!.messages.filter(([role]) => role === 'user').map(([,text]) => text)).toEqual([
    'Hello','【世界书 · Greeting】\nAutomatic','【世界书 · Tower】\nBeacon','Continue',
  ]);
});

it('rolls back an unsuccessful material batch before any continuation or activation write', async () => {
  db.exec("CREATE TRIGGER reject_second BEFORE INSERT ON entries WHEN NEW.type='material' AND EXISTS (SELECT 1 FROM entries WHERE type='material') BEGIN SELECT RAISE(ABORT,'write failed'); END");
  provider.next(output => output.requestTool('', ['tower','tower']));
  const end = terminal();
  send();
  expect(await end).toMatchObject({ event:'run.stopped',data:{stop_reason:'message_persist_failed'} });
  expect(provider.calls).toHaveLength(1);
  expect(db.prepare("SELECT COUNT(*) AS n FROM entries WHERE type='material'").get()?.n).toBe(0);
  expect(seen.some(e => e.event === 'session.context_activation.updated')).toBe(false);
});

it('retains a committed read and its activation if the subsequent assistant write fails', async () => {
  db.exec("CREATE TRIGGER reject_assistant BEFORE INSERT ON entries WHEN NEW.role='assistant' BEGIN SELECT RAISE(ABORT,'write failed'); END");
  provider.next(output => output.requestTool());
  provider.next(output => output.finish('Done.'));
  const end = terminal();
  send();
  expect(await end).toMatchObject({ event:'run.stopped',data:{stop_reason:'message_persist_failed'} });
  expect(services.sessions.getContextActivation('s').ids?.lorebook).toEqual(['tower']);
  expect(db.prepare("SELECT material_id FROM entries WHERE type='material'").all()).toEqual([{material_id:'tower'}]);
});

it('runs with zero tools when there are no on-demand materials', async () => {
  services.worlds.update('world', {lorebook:{entries:[]}});
  provider.next(output => output.finish('Done.'));
  const end = terminal();
  send();
  expect((await end).event).toBe('run.completed');
  expect(provider.calls[0]!.tools).toEqual([]);
});

it('scans the previous Run across multiple assistant messages and a discarded prompt checkpoint', async () => {
  services.worlds.update('world', { lorebook:{entries:[
    {id:'log', prompt:'private keyword', load:{mode:'on_demand', description:'Consult the log'}},
    {id:'mentioned',prompt:'Context about the tower',load:{mode:'on_mention',keywords:['lighthouse']}},
    {id:'private',prompt:'Only when the player mentions it',load:{mode:'on_mention',keywords:['private keyword']}},
  ]} });
  async function round(text: string) {
    const end = terminal();
    const {runId} = narrative.submit({sessionId:'s', input:{text}, expectedTipEntryId:services.sessions.require('s').tipEntryId});
    expect((await end).event).toBe('run.completed');
    return runId;
  }
  provider.next(output => output.requestTool('First response.', ['log']));
  provider.next(output => output.finish('Second response.'));
  const previous = await round('At the lighthouse');
  // Simulate a published sliding-window checkpoint with no retained historical Run.
  db.prepare('UPDATE runs SET context_checkpoint_json=? WHERE id=?')
    .run(JSON.stringify({firstRunId:null,summaryEntryId:null}), previous);
  provider.next(output => output.finish('All clear.'));
  await round('Continue');
  expect(services.sessions.getContextActivation('s').ids?.lorebook).toEqual(['mentioned']);
  expect(JSON.stringify(provider.calls.at(-1)!.messages)).not.toContain('At the lighthouse');
  provider.next(output => output.finish('Done.'));
  await round('Continue');
  expect(services.sessions.getContextActivation('s').ids?.lorebook).toEqual([]);
});
