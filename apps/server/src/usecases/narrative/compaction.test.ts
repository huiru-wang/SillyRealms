import { seedMessage, storedMetrics } from '../../testing/run-fixtures.js';
import { worldPublication } from '../../testing/fixtures.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '../../errors.js';
import { openDatabase } from '../../infrastructure/database/connection.js';
import { EventHub } from '../../infrastructure/events/event-hub.js';
import type { ModelClient, ModelEvent, ModelInfo, ModelUsage } from '../../infrastructure/model/client.js';
import { createServices, type Services } from '../../services.js';
import { memoryCredentials } from '../../testing/credentials.js';
import { narrativePreset, withEmptyModelNotes } from '../../testing/fixtures.js';
import { createNarrativeUsecases, type NarrativeUsecases } from './index.js';
import type { NarrativeEvent, NarrativeTerminalEvent } from './events.js';
import { bindTransaction } from '../../infrastructure/database/transaction.js';

const model: ModelInfo = {
  providerId: 'provider', modelId: 'model', name: 'Model', contextWindow: 64000, maxTokens: 8192,
  api: 'test', input: ['text'], reasoning: false, thinkingLevels: ['off'], thinkingLevelMap: null,
  promptCache: null, supportsMidConversationSystemMessages: true,
};
const usage: ModelUsage = { inputTokens: 20, outputTokens: 5, totalTokens: 25, cacheReadTokens: 0, cacheWriteTokens: 0 };
function done(content = 'summary', measured: ModelUsage | null = usage): ModelEvent {
  return { type: 'done', finishReason: 'stop', usage: measured,
    snapshot: { role: 'assistant', content, reasoning_content: '', tool_calls: [] } };
}
let db: DatabaseSync, root: string, services: Services, hub: EventHub, narrative: NarrativeUsecases;
let stream: ReturnType<typeof vi.fn<ModelClient['stream']>>, seen: NarrativeEvent[];
beforeEach(async () => {
  db = openDatabase(':memory:'); root = mkdtempSync(join(tmpdir(), 'sr-compaction-'));
  services = createServices(db, root, memoryCredentials());
  const credentialRef = services.credentials.referenceFor('model');
  await services.credentials.set(credentialRef, 'test');
  services.models.create({ id: 'model', name: 'Model', providerId: 'provider', modelId: 'model', credentialRef });
  const preset = narrativePreset(); preset.config.contextStrategy.maxContextTokens = 1500;
  services.presets.create({ ...preset, id: 'preset' });
  services.worlds.create({ id: 'world', name: 'World', specVersion: '0.5', publication: worldPublication(),
    characters: [{ id: 'traveler', name: 'Traveler', user_selectable: true }], openings: [{ id: 'opening', name: 'Opening', content: 'Start' }],
  });
  services.sessions.create({ id: 'session', worldId: 'world', runtimeConfig: { narrativePresetId: 'preset', apiModelConfigId: 'model' }, userCharacterId: 'traveler' });
  hub = new EventHub(); seen = [];
  hub.subscribe('session', event => seen.push(structuredClone(event) as NarrativeEvent));
  stream = vi.fn<ModelClient['stream']>(async function* () { yield { type: 'request_started' }; yield done(); });
  narrative = createNarrativeUsecases({ ...services, events: hub, transaction: bindTransaction(db),
    modelClient: { resolve: () => model, assertMessageOrder: vi.fn(), stream },
  });
});
afterEach(async () => {
  await narrative.shutdown(); vi.restoreAllMocks(); db.close(); rmSync(root, { recursive: true, force: true });
});
function seed(oldSize = 7000) {
  for (let i = 0; i < 8; i++) seedMessage(services, 'session', {
    id: 'old-' + i, runId: 'past-' + i, type: 'message', role: 'assistant',
    payload: { message: { role: 'assistant', content: i < 3 ? 'Old story ' + 'x'.repeat(oldSize) : 'Recent ' + i, timestamp: i } },
  });
  services.sessions.setRunState('session', 'past-7', [{ id: 'coins', value: 3 }]);
}
function submit(sessionId = 'session') {
  const finished = new Promise<NarrativeTerminalEvent>(resolve => {
    const unsubscribe = hub.subscribe(sessionId, event => {
      if (event.event === 'run.completed' || event.event === 'run.stopped') {
        unsubscribe(); resolve(event as NarrativeTerminalEvent);
      }
    });
  });
  const accepted = narrative.submit({ sessionId, input: { text: 'Current input' },
    expectedTipEntryId: services.sessions.require(sessionId).tipEntryId });
  return { accepted, finished };
}
const summaries = () => services.sessions.getHistory('session').filter(entry => entry.type === 'compaction');
const total = () => seen.filter(event => event.event === 'run.usage').at(-1)?.data.usage;

describe('summary execution and accounting', () => {
  it('forwards the saved sampling parameters and thinking depth through both summary and main narrative requests', async () => {
    const preset = services.presets.require('preset');
    services.presets.update(preset.id, { config: {
      ...preset.config, modelParameters: { temperature: 0.735, topP: 0.94, frequencyPenalty: -0.5, presencePenalty: 0, thinkingEnabled: true, thinkingLevel: 'xhigh' },
    } });
    seed();
    expect(await submit().finished).toMatchObject({ event: 'run.completed' });
    expect(stream).toHaveBeenCalledTimes(2);
    for (const [, , request] of stream.mock.calls) {
      expect(request).toMatchObject({ temperature: 0.735, topP: 0.94, frequencyPenalty: -0.5, presencePenalty: 0, thinkingEnabled: true, thinkingLevel: 'xhigh' });
    }
  });

  it('saves one summary before generation, publishes only summary milestones, and accounts requests once', async () => {
    const lines: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((line: string) => { lines.push(line); });
    stream.mockImplementation(async function* (selected, messages, options) {
      options.onDiagnostic?.({ type: 'request', source: 'provider_payload', data: { model: selected.modelId, messages } });
      yield { type: 'request_started' };
      options.onDiagnostic?.({ type: 'response', source: 'sdk_message', data: { content: 'summary', usage } });
      yield done();
    });
    seed();
    let savedWhenNotified = false;
    hub.subscribe('session', event => {
      if (event.event === 'run.summarized') savedWhenNotified = Boolean(storedMetrics(db, String(event.data.runId)).summaries[String(event.data.entryId)]);
    });
    const { accepted, finished } = submit();
    expect(await finished).toMatchObject({ event: 'run.completed', data: { savedMessageIds: [accepted.userEntryId, accepted.assistantEntryId] } });
    const summary = summaries()[0]!;
    expect(savedWhenNotified).toBe(true);
    expect(summary).toMatchObject({ parentId: accepted.userEntryId, runId: accepted.runId, role: null,
      payload: { summary: 'summary' }, extData: { summary: { coveredThroughEntryId: 'old-2', sourceHash: expect.any(String) } },
      status: null,
    });
    expect(storedMetrics(db, accepted.runId).summaries[summary.id]).toMatchObject({ requests: [{ provider: 'provider', modelId: 'model', usage }] });
    expect(services.sessions.getEntry('session', accepted.assistantEntryId)?.parentId).toBe(summary.id);
    expect(services.state.getCurrentRun('session')).toEqual({ coins: 3 });
    expect(seen.map(event => event.event)).toEqual(['run.created', 'run.summarizing', 'run.summarized', 'run.delta', 'session.context_activation.updated', 'run.usage', 'run.completed']);
    expect(seen.every(event => !('phase' in event.data))).toBe(true);
    expect(stream).toHaveBeenCalledTimes(2);
    const summaryInput = JSON.parse(stream.mock.calls[0]![1][1]!.content);
    expect(summaryInput.messages).toHaveLength(5);
    expect(JSON.stringify(summaryInput)).not.toContain('Current input');
    const generation = stream.mock.calls[1]![1].slice(0, -3).map(message => message.content);
    expect(generation).toEqual(['summary', '继续', 'Recent 3', '继续', 'Recent 4', '继续', 'Recent 5', '继续', withEmptyModelNotes('Recent 6'), '继续', withEmptyModelNotes('Recent 7'), 'Current input']);
    expect(total()).toMatchObject({ knownUsage: { totalTokens: 50 } });
    expect(services.sessions.recordedUsage('session')).toMatchObject({ recordedRequestCount: 2, knownUsage: { totalTokens: 50 } });
    expect(narrative.list('session', {}).items[0]?.messages.map(entry => entry.role)).toEqual(['user', 'assistant']);
    const logs = lines.map(line => {
      const match = /^\[[^\]]+\] \[([^\]]+)\] \[(.*)\]$/u.exec(line)!;
      return { event: match[1], data: JSON.parse(match[2]!) };
    });
    expect(logs.filter(item => item.event === 'model.request' || item.event === 'model.response')
      .map(item => [item.event, item.data.purpose])).toEqual([
      ['model.request', 'summary'], ['model.response', 'summary'],
      ['model.request', 'narrative'], ['model.response', 'narrative'],
    ]);
    expect(logs.filter(item => item.event === 'context.completed')).toHaveLength(1);
    expect(logs.findIndex(item => item.event === 'context.completed')).toBeGreaterThan(
      logs.findIndex(item => item.event === 'run.summarized'));
    expect(logs.every(item => item.data.runId === accepted.runId)).toBe(true);

  });

  it('stops after one over-capacity summary, keeps it and its metrics, then can submit from the compaction tip', async () => {
    seed();
    stream.mockImplementationOnce(async function* () { yield { type: 'request_started' }; yield done('s'.repeat(9000)); });
    const { accepted, finished } = submit();
    expect(await finished).toMatchObject({ event: 'run.stopped', data: { stop_reason: 'summary_capacity_exceeded', savedMessageIds: [accepted.userEntryId] } });
    expect(stream).toHaveBeenCalledTimes(1);
    const summary = summaries()[0]!;
    expect(services.sessions.require('session').tipEntryId).toBe(summary.id);
    expect(services.sessions.getRun('session', accepted.runId)).toMatchObject({ stopReason: 'summary_capacity_exceeded' });
    expect(total()).toMatchObject({ knownUsage: { totalTokens: 25 } });
    const preset = services.presets.require('preset', 'narrative'); preset.config.contextStrategy.maxContextTokens = 20000;
    services.presets.update('preset', { config: preset.config });
    expect(await submit().finished).toMatchObject({ event: 'run.completed' });
    expect(summaries()).toHaveLength(1);
    const restored = services.sessions.getContextHistory('session', services.sessions.require('session').tipEntryId!);
    expect(restored.summary).toBeNull();
    expect(restored.entries[0]?.runId).toBe('past-0');
  });

  it.each(['provider', 'length', 'empty', 'tool', 'incomplete'] as const)('discards %s summary output and all of its accounting', async kind => {
    seed();
    stream.mockImplementation(async function* () {
      yield { type: 'request_started' };
      yield { type: 'delta', delta: { content: 'Unfinished summary' } };
      if (kind === 'incomplete') return;
      const event = done(kind === 'empty' ? ' ' : 'Partial') as Extract<ModelEvent, { type: 'done' }>;
      if (kind === 'provider') yield { type: 'error', snapshot: event.snapshot, usage, stopReason: 'provider_error' };
      else yield { ...event, finishReason: kind === 'length' ? 'length' : kind === 'tool' ? 'tool_calls' : 'stop' };
    });
    const { accepted, finished } = submit();
    expect(await finished).toMatchObject({ event: 'run.stopped', data: { stop_reason: 'summary_failed' } });
    expect(summaries()).toEqual([]);
    expect(services.sessions.getRun('session', accepted.runId).messages).toHaveLength(1);
    expect(total()).toMatchObject({ knownUsage: { totalTokens: 0 } });
    expect(services.sessions.recordedUsage('session').recordedRequestCount).toBe(0);
    expect(seen.map(event => event.event)).toEqual(['run.created', 'run.summarizing', 'run.usage', 'run.stopped']);
    expect(stream).toHaveBeenCalledTimes(1);
  });

  it('saves successful summary usage as null when unknown and retains ordinary failed-generation metrics', async () => {
    seed();
    stream.mockImplementationOnce(async function* () { yield { type: 'request_started' }; yield done('Summary', null); })
      .mockImplementationOnce(async function* () {
        yield { type: 'request_started' };
        yield { type: 'error', snapshot: { role: 'assistant', content: 'Partial narrative', reasoning_content: '', tool_calls: [] },
          usage: null, stopReason: 'provider_error' };
      });
    const { accepted, finished } = submit();
    expect(await finished).toMatchObject({ event: 'run.stopped', data: { stop_reason: 'provider_error' } });
    expect(storedMetrics(db, accepted.runId).summaries[summaries()[0]!.id]?.requests[0]?.usage).toBeNull();
    expect(storedMetrics(db, accepted.runId).main?.requests[0]?.usage).toBeNull();
    expect(total()).toMatchObject({ recordedRequestCount: 2, unknownUsageRequestCount: 2 });
    expect(services.sessions.recordedUsage('session')).toMatchObject({ recordedRequestCount: 2, unknownUsageRequestCount: 2 });
  });

  it('uses the final snapshot rather than requiring summary deltas to match it', async () => {
    seed();
    stream.mockImplementationOnce(async function* () {
      yield { type: 'request_started' }; yield { type: 'delta', delta: { content: 'Draft' } }; yield done('Revised summary');
    });
    await submit().finished;
    expect(summaries()[0]?.payload.summary).toBe('Revised summary');
    expect(stream.mock.calls[1]?.[1][0]?.content).toBe('Revised summary');
  });

  it('cancels a stalled summary, releases the execution lock and ignores late output', async () => {
    seed();
    let unblock!: (value: IteratorResult<ModelEvent>) => void;
    let pending!: () => void;
    const waiting = new Promise<void>(resolve => { pending = resolve; });
    stream.mockImplementationOnce(() => ({ [Symbol.asyncIterator]() {
      let started = false;
      return { next: () => {
        if (!started) { started = true; return Promise.resolve({ done: false as const, value: { type: 'request_started' as const } }); }
        pending(); return new Promise<IteratorResult<ModelEvent>>(resolve => { unblock = resolve; });
      }, return: () => new Promise<IteratorResult<ModelEvent>>(() => {}) };
    } }));
    const { accepted, finished } = submit();
    await waiting;
    expect(() => submit()).toThrow('RUN_ALREADY_ACTIVE');
    narrative.stop('session', accepted.runId, accepted.assistantEntryId);
    expect(await finished).toMatchObject({ data: { stop_reason: 'cancelled' } });
    expect(summaries()).toEqual([]);
    expect(total()).toMatchObject({ knownUsage: { totalTokens: 0 } });
    unblock({ done: false, value: done('Too late') });
    expect(await submit().finished).toMatchObject({ event: 'run.completed' });
    expect(summaries()).toHaveLength(1);
    expect(summaries()[0]?.payload.summary).not.toBe('Too late');
  });

  it('keeps a committed summary when stopped between summary and narrative and holds the lock through notification', async () => {
    seed();
    let refused = false;
    hub.subscribe('session', event => {
      if (event.event === 'run.summarized') {
        try { narrative.submit({ sessionId: 'session', input: { text: 'Other' }, expectedTipEntryId: services.sessions.require('session').tipEntryId }); }
        catch (error) { refused = error instanceof AppError && error.code === 'RUN_ALREADY_ACTIVE'; }
        narrative.stop('session', event.data.runId as string, event.data.assistantEntryId as string);
      }
    });
    expect(await submit().finished).toMatchObject({ data: { stop_reason: 'cancelled' } });
    expect(refused).toBe(true);
    expect(summaries()).toHaveLength(1);
    expect(stream).toHaveBeenCalledTimes(1);
    expect(total()).toMatchObject({ knownUsage: { totalTokens: 25 } });
  });

  it('discards an unfinished summary on shutdown and does not lock another session', async () => {
    seed();
    services.sessions.create({ id: 'other', worldId: 'world', runtimeConfig: { narrativePresetId: 'preset', apiModelConfigId: 'model' }, userCharacterId: 'traveler' });
    let started!: () => void;
    const waiting = new Promise<void>(resolve => { started = resolve; });
    stream.mockImplementationOnce(async function* () {
      yield { type: 'request_started' }; started(); await new Promise(() => {});
    });
    const run = submit(); await waiting;
    expect(await submit('other').finished).toMatchObject({ event: 'run.completed' });
    await narrative.shutdown();
    expect(await run.finished).toMatchObject({ data: { stop_reason: 'server_shutdown' } });
    expect(summaries()).toEqual([]);
    expect(total()).toMatchObject({ knownUsage: { totalTokens: 0 } });
  });

  it('keeps the user if summary persistence fails and releases the lock', async () => {
    seed();
    const write = vi.spyOn(services.sessions, 'publishContext').mockImplementationOnce(() => { throw new Error('disk'); });
    const { accepted, finished } = submit();
    expect(await finished).toMatchObject({ data: { stop_reason: 'message_persist_failed', savedMessageIds: [accepted.userEntryId] } });
    expect(summaries()).toEqual([]);
    expect(total()).toMatchObject({ knownUsage: { totalTokens: 0 } });
    write.mockRestore();
    expect(await submit().finished).toMatchObject({ event: 'run.completed' });
  });

  it('rejects a summary request over the model input budget without invoking a model', async () => {
    seed(70000);
    expect(await submit().finished).toMatchObject({ data: { stop_reason: 'summary_capacity_exceeded' } });
    expect(stream).not.toHaveBeenCalled();
    expect(seen.map(event => event.event)).toEqual(['run.created', 'run.usage', 'run.stopped']);
  });

  it('switches rolling → sliding → rolling using only the predecessor’s adopted range', async () => {
    seed();
    const first = submit();
    await first.finished;
    const summary = summaries()[0]!;
    const preset = services.presets.require('preset', 'narrative');
    const switchTo = (strategy: 'sliding_window' | 'rolling_summary') => {
      preset.config.contextStrategy.strategy = strategy;
      preset.config.contextStrategy.maxContextTokens = 10000;
      services.presets.update('preset', { config: preset.config });
    };
    const history = () => services.sessions.getContextHistory('session', services.sessions.require('session').tipEntryId!);
    expect(history().summary?.id).toBe(summary.id);
    switchTo('sliding_window');
    const second = submit();
    expect(services.sessions.getContextAttempt('session', second.accepted.userEntryId).config?.contextStrategy.strategy).toBe('sliding_window');
    expect(history().summary?.id).toBe(summary.id);
    await second.finished;
    expect(history().summary).toBeNull();
    expect(history().entries[0]?.runId).toBe('past-3');
    switchTo('rolling_summary');
    await submit().finished;
    expect(history().summary).toBeNull();
    expect(history().entries[0]?.runId).toBe('past-3');
    expect(stream).toHaveBeenCalledTimes(4);
    for (const [, messages] of stream.mock.calls.slice(2)) {
      expect(messages.some(m => m.role === 'system' && m.content === summary.payload.summary)).toBe(false);
      expect(messages.some(m => m.content.includes('Old story'))).toBe(false);
    }
  });

  it('restores the surviving checkpoint after truncating two whole tail runs', async () => {
    seed();
    const kept = submit();
    await kept.finished;
    const summary = summaries()[0]!;
    const preset = services.presets.require('preset', 'narrative');
    preset.config.contextStrategy.strategy = 'sliding_window';
    services.presets.update('preset', { config: preset.config });
    const next = submit();
    await next.finished;
    const last = submit();
    await last.finished;
    expect(services.sessions.getContextHistory('session', last.accepted.assistantEntryId).summary).toBeNull();
    // Simulate a tail deletion at the storage boundary. No surviving Run needs a checkpoint update.
    bindTransaction(db)(() => {
      db.prepare('DELETE FROM entries WHERE session_id=? AND run_id IN (?,?)').run('session', next.accepted.runId, last.accepted.runId);
      db.prepare('DELETE FROM runs WHERE session_id=? AND id IN (?,?)').run('session', next.accepted.runId, last.accepted.runId);
      db.prepare('UPDATE sessions SET tip_entry_id=? WHERE id=?').run(kept.accepted.assistantEntryId, 'session');
    });
    const restored = services.sessions.getContextHistory('session', services.sessions.require('session').tipEntryId!);
    expect(restored.entries[0]?.runId).toBe('past-3');
    expect(restored.entries.at(-1)?.id).toBe(kept.accepted.assistantEntryId);
    expect(restored.summary?.id).toBe(summary.id);
  });

  it('publishes the checkpoint before the main request, even if the provider fails', async () => {
    seed();
    stream.mockImplementationOnce(async function* () { yield { type: 'request_started' }; yield done('Adopted short summary'); });
    let checkpointAtRequest: unknown;
    stream.mockImplementationOnce(async function* () {
      const tip = services.sessions.require('session').tipEntryId!;
      const restored = services.sessions.getContextHistory('session', tip);
      checkpointAtRequest = [restored.entries[0]?.runId, restored.summary?.id];
      yield { type: 'request_started' };
      throw new Error('provider failure');
    });
    const failed = submit();
    expect(await failed.finished).toMatchObject({ event: 'run.stopped' });
    const summary = summaries()[0]!;
    expect(checkpointAtRequest).toEqual(['past-3', summary.id]);
    expect(await submit().finished).toMatchObject({ event: 'run.completed' });
    const next = stream.mock.calls.at(-1)![1];
    expect(next.some(message => message.content === 'Adopted short summary')).toBe(true);
    expect(next.some(message => message.content.includes('Old story'))).toBe(false);
  });

  it('regenerates from the predecessor using the new limits and rejects a late publish from the old attempt', async () => {
    seed();
    const preset = services.presets.require('preset', 'narrative');
    preset.config.contextStrategy.strategy = 'sliding_window';
    services.presets.update('preset', { config: preset.config });
    const first = submit();
    await first.finished;
    expect(stream.mock.calls[0]![1].some(message => message.content.includes('Old story'))).toBe(false);
    preset.config.contextStrategy.maxContextTokens = 20000;
    services.presets.update('preset', { config: preset.config });
    const finished = new Promise<void>(resolve => {
      const unsubscribe = hub.subscribe('session', event => {
        if (event.event === 'run.completed' || event.event === 'run.stopped') { unsubscribe(); resolve(); }
      });
    });
    const retry = narrative.regenerate('session');
    expect(retry.runId).toBe(first.accepted.runId);
    expect(retry.assistantEntryId).not.toBe(first.accepted.assistantEntryId);
    const snapshot = services.sessions.getContextHistory('session', retry.userEntryId);
    expect(snapshot.entries[0]?.runId).toBe('past-0');
    expect(services.sessions.getContextAttempt('session', retry.userEntryId).config).toMatchObject({ contextWindow: model.contextWindow, modelMaxTokens: model.maxTokens,
      contextStrategy: { maxContextTokens: 20000, strategy: 'sliding_window' } });
    await finished;
    expect(stream.mock.calls[1]![1].some(message => message.content.includes('Old story'))).toBe(true);
    expect(() => services.sessions.publishContext('session', retry.runId, first.accepted.assistantEntryId,
      retry.assistantEntryId, { firstRunId: retry.runId, summaryEntryId: null })).toThrow('TIP_CONFLICT');
    expect(services.sessions.getContextHistory('session', retry.assistantEntryId).entries[0]?.runId).toBe('past-0');
  });

  it('merges the previous summary with only newly covered history and exposes only ordinary messages in run details', async () => {
    seed(); await submit().finished;
    const first = summaries()[0]!;
    for (let i = 0; i < 7; i++) seedMessage(services, 'session', {
      id: 'new-' + i, runId: 'new-run-' + i, type: 'message', role: 'user',
      payload: { message: { role: 'user', content: 'New story ' + 'n'.repeat(1200), timestamp: 100 + i } },
    });
    const run = submit(); await run.finished;
    const input = JSON.parse(stream.mock.calls[2]![1][1]!.content);
    expect(input.previousSummary).toBe(first.payload.summary);
    expect(input.messages.slice(0, 2).map((message: {content:string}) => message.content)).toEqual(['继续', 'Recent 3']);
    expect(JSON.stringify(input)).not.toContain('Old story');
    const second = summaries()[1]!;
    expect(second.seq).toBeGreaterThan(first.seq);
    expect(second.extData.summary).toMatchObject({ coveredThroughEntryId: 'new-1' });
    expect(services.sessions.getRun('session', run.accepted.runId).messages.map(entry => entry.id))
      .toEqual([run.accepted.userEntryId]);
    expect(services.sessions.getRun('session', run.accepted.runId))
      .toMatchObject({ stopReason: 'summary_capacity_exceeded' });
  });

  it('protects summary creation and metadata from generic entry mutations', async () => {
    seed(); await submit().finished;
    const entry = summaries()[0]!;
    expect(() => services.sessions.appendSummary('session', {id:'forged',parentId:entry.id,runId:'foreign',text:'Forged',coveredThroughEntryId:'old-0',sourceHash:'incorrect',metrics:null})).toThrow('TIP_CONFLICT');
    expect(services.sessions.getEntry('session','forged')).toBeNull();
  });
});
