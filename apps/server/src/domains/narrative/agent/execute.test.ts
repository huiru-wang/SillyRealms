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
    lorebook: { entries: [{ id: 'tower', title: 'Tower', load: { mode: 'on_mention', keywords: ['lighthouse'] }, prompt: 'Beacon' }] },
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
  expect(provider.calls[1]?.messages).toContainEqual(['toolResult',[{type:'text',text:'Tower\nBeacon'}]]);
  expect(storedMetrics(db,receipt.runId).main?.requests).toHaveLength(2);
  expect(seen.filter(e => e.event === 'run.tool').map(e=>e.data.active)).toEqual([true,false]);
  expect(receipt).not.toHaveProperty('assistantEntryId');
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
