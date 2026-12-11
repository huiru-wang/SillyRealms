import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createServices } from '../../app/services.js';
import { createUsecases } from '../../app/usecases.js';
import { memoryCredentials } from '../../testing/credentials.js';
import { narrativePreset, worldPublication } from '../../testing/fixtures.js';
import { storedMetrics } from '../../testing/run-fixtures.js';
import { openDatabase } from '../../infrastructure/database/connection.js';
import { bindTransaction } from '../../infrastructure/database/transaction.js';
import { EventHub, type SessionEvent } from '../../infrastructure/events/event-hub.js';
import { createScriptedProvider } from '../../infrastructure/model/adapters/pi/testing/provider.js';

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
    lorebook: { entries: [{ id: 'tower', title: 'Tower', load: { mode: 'on_mention', keywords: ['Hello'] }, prompt: 'Beacon' }] },
    openings: [{ id: 'start', name: 'Start', content: 'Opening' }] });
  services.sessions.create({ id: 's', worldId: 'world', userCharacterId: 'player',
    runtimeConfig: { narrativePresetId: 'preset', apiModelConfigId: 'connection' } });
  events = new EventHub();
  seen = [];
  events.subscribe('s', event => seen.push(event));
  narrative = assemble('s');
});

function assemble(trialSessionId?: string) {
  return createUsecases({ services, transaction: bindTransaction(db), events,
    piModels: provider.models, narrativeAgentSessionId: trialSessionId }).narrative;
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

it('runs the compiled prompt once per attempt and replaces the committed assistant and metrics on regeneration', async () => {
  for (const text of ['First', 'Second']) {
    provider.next(output => { output.text(text); output.finish(text); });
  }
  const first = terminal();
  const receipt = send();
  expect((await first).event).toBe('run.completed');
  const initial = storedMetrics(db, receipt.runId).main!.requests[0]!;
  const second = terminal();
  const retry = narrative.regenerate('s');
  expect((await second).event).toBe('run.completed');
  expect(retry).toMatchObject({ userEntryId: receipt.userEntryId, runId: receipt.runId, deletedMessageIds: [receipt.assistantEntryId] });
  expect(retry.assistantEntryId).not.toBe(receipt.assistantEntryId);
  expect(narrative.get('s', receipt.runId).messages.map(item => item.content)).toEqual(['Hello', 'Second']);
  expect(provider.calls).toHaveLength(2);
  for (const call of provider.calls) {
    expect(call.messages).toEqual([['user', 'Hello'], ['user', '【世界书 · Tower】\nBeacon'], ['system', 'Stay in character']]);
    expect(call).toMatchObject({ apiKey: 'fixture-key', maxRetries: 0, maxTokens: 4096 });
  }
  expect(vi.mocked(console.log).mock.calls.filter(([line]) =>
    String(line).includes('[run.created]') && String(line).includes('"bodyExecutor":"pi-agent"'))).toHaveLength(2);
  const main = storedMetrics(db, receipt.runId).main!;
  expect(main.requests).toHaveLength(1);
  expect(main.requests[0]).toMatchObject({ provider: 'test', modelId: 'story', usage: { inputTokens: 7, outputTokens: 3 } });
  expect(main.context?.requestId).toBe(main.requests[0]!.requestId);
  expect(main.context?.requestId).not.toBe(initial.requestId);
  expect(seen.filter(e => e.event === 'run.delta')).toHaveLength(4);
  expect(seen.filter(e => e.event === 'run.usage')).toHaveLength(2);
  expect(seen.filter(e => e.event === 'run.completed' || e.event === 'run.stopped')).toHaveLength(2);
});

it('settles stopped partial output while the provider is stalled and ignores late completion', async () => {
  let finish!: (text: string) => void;
  provider.next(output => { output.text('Part'); finish = output.finish; });
  const stopped = terminal();
  const receipt = send();
  const unsubscribe = events.subscribe('s', e => {
    if (e.event !== 'run.delta') return;
    unsubscribe();
    narrative.stop('s', receipt.runId, receipt.assistantEntryId);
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

it('stops on an unsolicited tool request without a second model invocation', async () => {
  provider.next(output => output.requestTool());
  const finished = terminal();
  const receipt = send();
  expect(await finished).toMatchObject({ event: 'run.stopped', data: { stop_reason: 'tool_execution_unsupported' } });
  expect(storedMetrics(db, receipt.runId).main?.requests).toHaveLength(1);
  expect(provider.calls).toHaveLength(1);
});

it('counts a provider attempt even when stopped synchronously as the request opens', async () => {
  const finished = terminal();
  const receipt = send();
  provider.next(() => {
    narrative.stop('s', receipt.runId, receipt.assistantEntryId);
    throw new Error('Provider interrupted');
  });
  expect(await finished).toMatchObject({ event: 'run.stopped', data: { stop_reason: 'cancelled' } });
  expect(storedMetrics(db, receipt.runId).main?.requests).toMatchObject([{ usage: null }]);
});

it.each([undefined, 's-other'])('uses a single direct model call when trial ID is %s', async trialId => {
  narrative = assemble(trialId);
  const direct = vi.spyOn(provider.models.client, 'stream');
  provider.next(output => output.finish('Direct'));
  const finished = terminal();
  send();
  expect((await finished).event).toBe('run.completed');
  expect(direct).toHaveBeenCalledTimes(1);
  expect(provider.calls).toHaveLength(1);
  expect(vi.mocked(console.log).mock.calls.some(([line]) =>
    String(line).includes('[run.created]') && String(line).includes('"bodyExecutor":"model"'))).toBe(true);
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
