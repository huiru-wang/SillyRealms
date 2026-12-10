import { MODEL_STATE_PROMPT } from '../state/index.js';
import { createStateUsecase } from '../state/index.js';
import { createPluginUsecases } from '../plugins/index.js';
import { seedMessage, storedMetrics } from '../../testing/run-fixtures.js';
import { worldPublication } from '../../testing/fixtures.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '../../platform/errors.js';
import { openDatabase } from '../../infrastructure/database/connection.js';
import { bindTransaction } from '../../infrastructure/database/transaction.js';
import { EventHub } from '../../infrastructure/events/event-hub.js';
import type {
  ModelClient, ModelEvent, ModelInfo, ModelSnapshot, ModelStopReason, ModelUsage,
} from '../../infrastructure/model/client.js';
import { createServices, type Services } from '../../app/services.js';
import { memoryCredentials } from '../../testing/credentials.js';
import { narrativePreset } from '../../testing/fixtures.js';
import type { NarrativeEvent, NarrativeTerminalEvent } from './events.js';
import { createNarrativeUsecases, type NarrativeUsecases, type SubmitInput } from './index.js';

const model: ModelInfo = {
  modelId: 'story-model', name: 'Story model', providerId: 'test-provider', api: 'openai-completions',
  reasoning: false, input: ['text'], contextWindow: 64000, maxTokens: 8192,
  thinkingLevels: ['off'], thinkingLevelMap: null, promptCache: null,
  supportsMidConversationSystemMessages: false,
};
const usage: ModelUsage = { inputTokens: 20, outputTokens: 5, totalTokens: 25, cacheReadTokens: 10, cacheWriteTokens: 0 };
const zeroUsage: ModelUsage = { inputTokens: 0, outputTokens: 0, totalTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
const wireUsage = (value: ModelUsage | null, recordedRequestCount = 1) => ({
  knownUsage: value ?? zeroUsage, recordedRequestCount, unknownUsageRequestCount: value === null ? recordedRequestCount : 0,
});
const snapshot = (content = '', extra: Partial<ModelSnapshot> = {}): ModelSnapshot => ({
  role: 'assistant', content, reasoning_content: '', tool_calls: [], ...extra,
});
const done = (content = '完整正文', extra: Partial<Extract<ModelEvent, { type: 'done' }>> = {}): ModelEvent => ({
  type: 'done', snapshot: snapshot(content), finishReason: 'stop', usage, ...extra,
});
const failure = (stopReason: ModelStopReason, content = '', extra: Partial<Extract<ModelEvent, { type: 'error' }>> = {}): ModelEvent => ({
  type: 'error', snapshot: snapshot(content), stopReason, usage, ...extra,
});
const text = (content: string): ModelEvent => ({ type: 'delta', delta: { content } });

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(yes => { resolve = yes; });
  return { promise, resolve };
}

let db: DatabaseSync, services: Services, dataRoot: string;
let logLines: string[];
let events: EventHub, narrative: NarrativeUsecases, seen: NarrativeEvent[];
let stream: ReturnType<typeof vi.fn<ModelClient['stream']>>;
let resolveModel: ReturnType<typeof vi.fn<ModelClient['resolve']>>;

beforeEach(async () => {
  logLines = [];
  vi.spyOn(console, 'log').mockImplementation((line: string) => { logLines.push(line); });
  db = openDatabase(':memory:');
  dataRoot = mkdtempSync(join(tmpdir(), 'sr-narrative-run-'));
  services = createServices(db, dataRoot, memoryCredentials());
  const credentialRef = services.credentials.referenceFor('model');
  await services.credentials.set(credentialRef, 'private-test-secret');
  services.models.create({ id: 'model', name: 'Model', providerId: model.providerId, modelId: model.modelId, credentialRef });
  services.presets.create({ ...narrativePreset(), id: 'preset' });
  services.worlds.create({
    id: 'world', name: 'World', specVersion: '0.7', publication: worldPublication(), state: { day: 1 },
    characters: [{ id: 'traveler', name: 'Traveler', user_selectable: true }],
    openings: [{ id: 'start', name: 'Start', content: 'An unused opening' }],
  });
  createSession('session');
  events = new EventHub();
  seen = [];
  events.subscribe('session', event => seen.push(structuredClone(event) as NarrativeEvent));
  stream = vi.fn<ModelClient['stream']>(async function* () {
    yield { type: 'request_started' };
    yield text('完整');
    yield text('正文');
    yield done();
  });
  resolveModel = vi.fn<ModelClient['resolve']>(() => model);
  narrative = createNarrativeUsecases({
    ...services, events, transaction: bindTransaction(db), modelClient: { resolve: resolveModel, assertMessageOrder: vi.fn(), stream },
  });
});

afterEach(async () => {
  await narrative.shutdown();
  for (const execution of new Set(seen.filter(event => event.event.startsWith('run.')).map(event => event.data.assistantEntryId))) assertLifecycle(execution);
  vi.restoreAllMocks();
  db.close();
  rmSync(dataRoot, { recursive: true, force: true });
});

function createSession(id: string) {
  return services.sessions.create({
    id, worldId: 'world', runtimeConfig: { narrativePresetId: 'preset', apiModelConfigId: 'model' }, userCharacterId: 'traveler',
    state: { coins: 2 },
  });
}
function terminal(sessionId = 'session') {
  return new Promise<NarrativeTerminalEvent>(resolve => {
    const unsubscribe = events.subscribe(sessionId, event => {
      if (event.event === 'run.completed' || event.event === 'run.stopped') {
        unsubscribe();
        resolve(event as NarrativeTerminalEvent);
      }
    });
  });
}
function submit(content = '玩家输入', sessionId = 'session') {
  const finished = terminal(sessionId);
  const accepted = narrative.submit({
    sessionId, input: { text: content }, expectedTipEntryId: services.sessions.require(sessionId).tipEntryId,
  });
  return { accepted, finished };
}
function history(sessionId = 'session') { return services.sessions.getHistory(sessionId); }
function texts(sessionId = 'session') { return history(sessionId).map(entry => (entry.payload.message as { content: string }).content); }
function script(items: ModelEvent[]) {
  stream.mockImplementation(async function* () {
    yield { type: 'request_started' };
    for (const item of items) yield item;
  });
}
function deltas(runId?: string) {
  return seen.filter((event): event is Extract<NarrativeEvent, { event: 'run.delta' }> =>
    event.event === 'run.delta' && (runId === undefined || event.data.runId === runId));
}
function finalMessage(runId?: string) { return deltas(runId).at(-1)?.data.messages[0]; }
function runUsage(runId: string) {
  return seen.find((event): event is Extract<NarrativeEvent, { event: 'run.usage' }> =>
    event.event === 'run.usage' && event.data.runId === runId)!.data.usage;
}
function allKeys(value: unknown): string[] {
  if (!value || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([key, item]) => [key, ...allKeys(item)]);
}
function assertLifecycle(assistantEntryId: string) {
  const own = seen.filter(event => event.data.assistantEntryId === assistantEntryId && event.event.startsWith('run.'));
  const runId = own[0]?.data.runId;
  expect(own[0]?.event).toBe('run.created');
  expect(own.filter(event => event.event === 'run.usage')).toHaveLength(1);
  expect(own.filter(event => event.event === 'run.completed' || event.event === 'run.stopped')).toHaveLength(1);
  expect(own.at(-2)?.event).toBe('run.usage');
  expect(['run.completed', 'run.stopped']).toContain(own.at(-1)?.event);
  for (const event of own) {
    expect(event.data).toMatchObject({ runId, sessionId: 'session', timestamp: expect.any(Number) });
    expect(allKeys(event)).not.toContain('error');
    expect(allKeys(event)).not.toContain('errorCode');
    expect(allKeys(event)).not.toContain('errorMessage');
    expect(JSON.parse(JSON.stringify(event))).toEqual(event);
    if (event.event === 'run.usage') {
      expect(Object.keys(event.data).sort()).toEqual(['assistantEntryId', 'model', 'provider', 'runId', 'sessionId', 'timestamp', 'usage']);
      if (event.data.usage !== null) expect(Object.keys(event.data.usage).sort()).toEqual([
        'knownUsage', 'recordedRequestCount', 'unknownUsageRequestCount',
      ]);
    } else if (event.event === 'run.created') {
      expect(event.data.messages).toHaveLength(1);
      expect(Object.keys(event.data.messages[0]).sort()).toEqual(['content', 'id', 'role', 'status', 'timestamp']);
    } else if (event.event === 'run.delta') {
      expect(event.data.messageId).toEqual(expect.any(String));
      expect(event.data.messages).toHaveLength(1);
      expect(event.data.messages[0].role).toBe('assistant');
    } else if (event.event === 'run.stopped') {
      expect(Object.keys(event.data).sort()).toEqual([
        'assistantEntryId', 'model', 'provider', 'runId', 'savedMessageIds', 'sessionId', 'stop_reason', 'timestamp', 'tipEntryId',
      ]);
    }
  }
  expect(JSON.stringify(own)).not.toContain('private-test-secret');
}

describe('unified narrative events and independent persistence', () => {
  it('saves the user before model work, then publishes one usage total and the committed assistant result', async () => {
    const observedPersisted: string[] = [];
    let committedActivation: unknown;
    events.subscribe('session', event => {
      if (event.event === 'run.created') observedPersisted.push(...services.sessions.getRun('session', String(event.data.runId)).messages.map(entry => entry.id));
      if (event.event === 'session.context_activation.updated') {
        services.cache.assertSessionWrite('session');
        committedActivation = services.sessions.getContextActivation('session').ids;
      }
      if (event.event === 'run.usage') observedPersisted.push(services.sessions.require('session').tipEntryId!);
    });
    const { accepted, finished } = submit();
    expect(stream).not.toHaveBeenCalled();
    expect(resolveModel).toHaveBeenCalledOnce(); // Synchronous catalog lookup freezes the model limits at admission.
    expect(texts()).toEqual(['玩家输入']);
    expect(history()[0]).toMatchObject({ id: accepted.userEntryId, runId: accepted.runId, extData: {}, status: 'complete' });
    expect(accepted.userMessage).toEqual({
      id: accepted.userEntryId, status: 'complete', role: 'user', content: '玩家输入', timestamp: history()[0]!.timestamp,
    });
    expect(accepted).not.toHaveProperty('capabilities');
    expect(await finished).toMatchObject({ event: 'run.completed', data: {
      runId: accepted.runId, provider: model.providerId, model: model.modelId,
      savedMessageIds: [accepted.userEntryId, accepted.assistantEntryId], tipEntryId: accepted.assistantEntryId,
    } });
    expect(committedActivation).toEqual({ characters: ['traveler'], lorebook: [] });
    expect(observedPersisted).toEqual([accepted.userEntryId, accepted.assistantEntryId]);
    expect(seen[0]).toMatchObject({ event: 'run.created', data: { messages: [accepted.userMessage] } });
    expect(texts()).toEqual(['玩家输入', '完整正文']);
    expect(history()[1]).toMatchObject({
      parentId: accepted.userEntryId, extData: {}, status: 'complete',
      payload: { message: snapshot('完整正文') },
    });
    expect(services.sessions.getRun('session', accepted.runId)).not.toHaveProperty('capabilities');
    expect(storedMetrics(db, history()[1]!.runId).main!.requests[0]!.requestId).not.toBe(accepted.runId);
    expect(seen.map(event => event.event)).toEqual(['run.created', 'run.delta', 'run.delta', 'run.delta', 'session.context_activation.updated', 'run.usage', 'run.completed']);
    expect(deltas().slice(0, -1).map(event => event.data.messages[0].delta.content)).toEqual(['完整', '正文']);
    expect(finalMessage()).toEqual({ role: 'assistant', delta: {}, snapshot: snapshot('完整正文'), finish_reason: 'stop' });
    expect(runUsage(accepted.runId)).toEqual(wireUsage(usage));
    expect(stream).toHaveBeenCalledOnce();
    expect(stream.mock.calls[0]![1].filter(message => message.role !== 'system').map(message => message.content)).toEqual(['玩家输入']);
    expect(services.state.getGlobal('world')).toEqual({ day: 1 });
    expect(services.state.getSession('session')).toEqual({ coins: 2 });
  });

  it('timestamps usage before the terminal result in publication order', async () => {
    let tick = Date.now();
    vi.spyOn(Date, 'now').mockImplementation(() => tick++);
    await submit().finished;
    const timestamps = seen.filter(event => event.event.startsWith('run.')).map(event => event.data.timestamp);
    expect(timestamps).toEqual([...timestamps].sort((left, right) => left - right));
  });

  it('treats the final SDK snapshot as a replacement, including corrections and removed tools', async () => {
    script([
      { type: 'delta', delta: { content: '错误草稿', reasoning_content: '初步思考', tool_calls: [{ index: 0, id: 'draft', function: { name: 'draft', arguments: '{' } }] } },
      done('校正正文', { snapshot: snapshot('校正正文', { reasoning_content: '校正思考' }) }),
    ]);
    const { finished } = submit();
    expect((await finished).event).toBe('run.completed');
    expect(finalMessage()).toMatchObject({ snapshot: snapshot('校正正文', { reasoning_content: '校正思考' }) });
    expect(history()[1]!.payload.message).toMatchObject(snapshot('校正正文', { reasoning_content: '校正思考' }));
    expect(JSON.stringify(history()[1]!.payload)).not.toContain('draft');
  });

  it.each([
    { name: 'provider failure', events: [text('半段'), failure('provider_error', '半段后续')], body: '半段后续', reason: 'provider_error', knownUsage: usage },
    { name: 'missing terminal', events: [text('半段')], body: '半段', reason: 'output_incomplete', knownUsage: null },
    { name: 'length limit', events: [text('半段'), done('半段后续', { finishReason: 'length' })], body: '半段后续', reason: 'output_limit_reached', knownUsage: usage },
    { name: 'deferred completion', events: [done('待续', { finishReason: 'deferred' })], body: '待续', reason: 'output_incomplete', knownUsage: usage },
    { name: 'provider abort', events: [failure('aborted', '已收到')], body: '已收到', reason: 'provider_aborted', knownUsage: usage },
    { name: 'provider context overflow', events: [failure('context_window_exceeded', '部分', { usage: null })], body: '部分', reason: 'provider_context_window_exceeded', knownUsage: null },
    { name: 'invalid model result', events: [failure('invalid_output', '可保存部分')], body: '可保存部分', reason: 'model_output_invalid', knownUsage: usage },
    { name: 'incomplete model result', events: [failure('incomplete_output', '可保存部分')], body: '可保存部分', reason: 'output_incomplete', knownUsage: usage },
  ])('persists partial output after $name and exposes only stop_reason', async ({ events: items, body, reason, knownUsage }) => {
    script(items);
    const { accepted, finished } = submit();
    expect(await finished).toMatchObject({ event: 'run.stopped', data: {
      stop_reason: reason, savedMessageIds: [accepted.userEntryId, accepted.assistantEntryId], tipEntryId: accepted.assistantEntryId,
    } });
    expect(texts()).toEqual(['玩家输入', body]);
    expect(storedMetrics(db, history()[1]!.runId).main!.requests[0]).not.toHaveProperty('status');
    expect(services.sessions.getRun('session', history()[0]!.runId)).toMatchObject({ status: 'stopped', stopReason: reason });
    expect(finalMessage()?.snapshot?.content).toBe(body);
    expect(runUsage(accepted.runId)).toEqual(wireUsage(knownUsage));
  });

  it.each([
    ['stop', 'model_output_invalid'], ['length', 'output_limit_reached'],
  ] as const)('preserves reasoning-only output and its outcome for finish reason %s', async (finishReason, reason) => {
    script([done('', { finishReason, snapshot: snapshot('', { reasoning_content: '已公开的思考' }) })]);
    const first = submit('第一轮');
    expect(await first.finished).toMatchObject({ event: 'run.stopped', data: { stop_reason: reason } });
    expect(narrative.list('session').items.find(run => run.id === first.accepted.runId))
      .toMatchObject({ status: 'stopped', stopReason: reason });
    expect(history()[1]!.payload.message).toMatchObject(snapshot('', { reasoning_content: '已公开的思考' }));
    script([done('下一轮正文')]);
    expect((await submit('下一轮').finished).event).toBe('run.completed');
    expect(stream.mock.calls[1]![1].filter(message => message.role !== 'system').map(message => [message.role, message.content])).toEqual([['user', '第一轮'], ['user', '下一轮']]);
  });

  it('streams and saves tool requests, but ends without running a tool or issuing another model request', async () => {
    const tool = { index: 0, id: 'call-1', type: 'function' as const, function: { name: 'search', arguments: '{"q":"river"}' } };
    script([
      { type: 'delta', delta: { tool_calls: [{ index: 0 }] } },
      { type: 'delta', delta: { tool_calls: [{ index: 0, id: 'call-1', type: 'function', function: { name: 'search', arguments: '{"q":' } }] } },
      { type: 'delta', delta: { tool_calls: [{ index: 0, function: { arguments: '"river"}' } }] } },
      done('', { snapshot: snapshot('', { tool_calls: [tool] }), finishReason: 'tool_calls' }),
    ]);
    const { accepted, finished } = submit();
    expect(await finished).toMatchObject({ event: 'run.stopped', data: { stop_reason: 'tool_execution_unsupported' } });
    expect(history()[1]!.payload.message).toMatchObject(snapshot('', { tool_calls: [tool] }));
    expect(finalMessage()).toMatchObject({ finish_reason: 'tool_calls', snapshot: snapshot('', { tool_calls: [tool] }) });
    expect(stream).toHaveBeenCalledOnce();
    expect(runUsage(accepted.runId)).toEqual(wireUsage(usage));
  });

  it('retains an unfinished tool fragment without inventing a successful tool call', async () => {
    script([{ type: 'delta', delta: { tool_calls: [{ index: 0, function: { arguments: '{' } }] } }]);
    expect(await submit().finished).toMatchObject({ event: 'run.stopped', data: { stop_reason: 'output_incomplete' } });
    expect(history()[1]!.payload.message).toMatchObject(snapshot('', {
      tool_calls: [{ index: 0, id: '', type: 'function', function: { name: '', arguments: '{' } }],
    }));
    expect(finalMessage()).not.toHaveProperty('finish_reason');
  });

  it('does not let a finished tool request masquerade as a normal completed answer', async () => {
    script([done('说明', { snapshot: snapshot('说明', { tool_calls: [
      { index: 0, id: 'call', type: 'function', function: { name: 'search', arguments: '{}' } },
    ] }) })]);
    expect(await submit().finished).toMatchObject({ event: 'run.stopped', data: { stop_reason: 'tool_execution_unsupported' } });
    expect(finalMessage()?.finish_reason).toBe('stop');
  });

  it.each([
    { name: 'empty provider failure', events: [failure('provider_error', '', { usage: null })], reason: 'provider_error', expectedUsage: null },
    { name: 'empty final answer', events: [done('')], reason: 'model_output_invalid', expectedUsage: usage },
    { name: 'whitespace only', events: [done('  \n ')], reason: 'model_output_invalid', expectedUsage: usage },
    { name: 'no terminal or content', events: [], reason: 'output_incomplete', expectedUsage: null },
    { name: 'authoritative empty replacement', events: [text('被替换的草稿'), done('')], reason: 'model_output_invalid', expectedUsage: usage },
  ])('does not create an empty assistant after $name', async ({ events: items, reason, expectedUsage }) => {
    script(items);
    const { accepted, finished } = submit();
    expect(await finished).toMatchObject({ event: 'run.stopped', data: {
      stop_reason: reason, savedMessageIds: [accepted.userEntryId], tipEntryId: accepted.userEntryId,
    } });
    expect(texts()).toEqual(['玩家输入']);
    expect(runUsage(accepted.runId)).toEqual(wireUsage(expectedUsage));
    expect(history()[0]).not.toHaveProperty('metrics');
  });

  it('continues from saved partial visible history and supports a body returned only in the final snapshot', async () => {
    script([failure('provider_error', '之前的半截故事', { usage: null })]);
    await submit('上一轮输入').finished;
    script([done('继续后的完整故事')]);
    const { accepted, finished } = submit('继续');
    expect(await finished).toMatchObject({ event: 'run.completed', data: { tipEntryId: accepted.assistantEntryId } });
    expect(stream.mock.calls[1]![1].filter(message => message.role !== 'system').map(message => [message.role, message.content])).toEqual([
      ['user', '上一轮输入'], ['assistant', '之前的半截故事'], ['user', '继续'],
    ]);
  });

  it('hides raw iterator failures and reports unknown usage for an attempted request', async () => {
    stream.mockImplementation(async function* () {
      yield { type: 'request_started' };
      yield text('已生成');
      throw new Error('key=private-test-secret, path=/private/model');
    });
    const { accepted, finished } = submit();
    expect(await finished).toMatchObject({ event: 'run.stopped', data: { stop_reason: 'provider_error' } });
    expect(texts()).toEqual(['玩家输入', '已生成']);
    expect(runUsage(accepted.runId)).toEqual(wireUsage(null));
    expect(JSON.stringify(seen)).not.toContain('/private/model');
  });
});

describe('pre-request and persistence failures', () => {
  it.each([
    ['MODEL_NOT_FOUND', 'model_not_found'],
    ['MODEL_CAPABILITY_UNSUPPORTED', 'model_capability_unsupported'],
    ['CONTEXT_BUDGET_EXCEEDED', 'context_budget_exceeded'],
  ] as const)('persists the user and emits true zero usage for %s before invocation', async (code, reason) => {
    resolveModel.mockImplementationOnce(() => { throw new AppError(code); });
    const { accepted, finished } = submit();
    expect(await finished).toMatchObject({ event: 'run.stopped', data: {
      stop_reason: reason, savedMessageIds: [accepted.userEntryId], tipEntryId: accepted.userEntryId,
    } });
    expect(runUsage(accepted.runId)).toEqual(wireUsage(zeroUsage, 0));
    expect(stream).not.toHaveBeenCalled();
    expect(deltas()).toEqual([]);
  });

  it.each([
    { kind: 'missing', reason: 'credential_not_configured' },
    { kind: 'unavailable', reason: 'credential_unavailable' },
  ])('keeps the user when credentials are $kind, without a model request', async ({ kind, reason }) => {
    const get = vi.spyOn(services.credentials, 'get');
    services.worlds.update('world', { characters: [{ id: 'traveler', name: 'Traveler', user_selectable: true, load: { mode: 'never' } }] });
    if (kind === 'missing') get.mockResolvedValueOnce(null);
    else get.mockRejectedValueOnce(new AppError('CREDENTIAL_STORE_ERROR', 'private-test-secret'));
    const { accepted, finished } = submit();
    expect(await finished).toMatchObject({ event: 'run.stopped', data: { stop_reason: reason } });
    expect(runUsage(accepted.runId)).toEqual(wireUsage(zeroUsage, 0));
    expect(stream).not.toHaveBeenCalled();
    expect(services.sessions.getContextActivation('session').ids).toEqual({ lorebook: [], characters: [] });
    expect(seen.map(e => e.event)).toContain('session.context_activation.updated');
  });

  it('retains saved users on unsupported context and preserves provider/model metadata where known', async () => {
    seedMessage(services, 'session', { id: 'bad', runId: 'old', type: 'message', role: 'assistant', payload: { message: { role: 'assistant', content: 'Wrong role', timestamp: 100 } } });
    db.prepare("UPDATE entries SET role='user' WHERE id='bad'").run();
    const prior = { lorebook: ['prior'], characters: [] };
    db.prepare('UPDATE sessions SET context_activation_json=? WHERE id=?').run(JSON.stringify(prior), 'session');
    const { accepted, finished } = submit();
    expect(await finished).toMatchObject({ event: 'run.stopped', data: { stop_reason: 'invalid_context' } });
    expect(seen[0]).toMatchObject({ event: 'run.created', data: { provider: model.providerId, model: model.modelId } });
    expect(history().at(-1)?.id).toBe(accepted.userEntryId);
    expect(services.sessions.getContextActivation('session').ids).toEqual(prior);
    expect(seen.map(e => e.event)).not.toContain('session.context_activation.updated');
    expect(runUsage(accepted.runId)).toEqual(wireUsage(zeroUsage, 0));
    expect(stream).not.toHaveBeenCalled();
  });

  it('uses null metadata when the configured model cannot be read', async () => {
    vi.spyOn(services.models, 'get').mockReturnValue(null);
    const { accepted, finished } = submit();
    expect(await finished).toMatchObject({ event: 'run.stopped', data: { provider: null, model: null, stop_reason: 'invalid_context' } });
    expect(seen[0]).toMatchObject({ event: 'run.created', data: { provider: null, model: null } });
    expect(runUsage(accepted.runId)).toEqual(wireUsage(zeroUsage, 0));
  });

  it('reports zero for local stream validation failure before request_started', async () => {
    stream.mockImplementation(() => { throw new AppError('MODEL_CAPABILITY_UNSUPPORTED'); });
    const { accepted, finished } = submit();
    expect(await finished).toMatchObject({ event: 'run.stopped', data: { stop_reason: 'model_capability_unsupported' } });
    expect(runUsage(accepted.runId)).toEqual(wireUsage(zeroUsage, 0));
  });

  it('rejects invalid input, stale tips and failed user writes without creating accepted-run events', async () => {
    for (const invalid of [
      { sessionId: 'session', input: { text: ' ' }, expectedTipEntryId: null },
      { sessionId: 'session', input: { text: 'Input' } },
      { sessionId: 'session', input: { text: 'Input' }, expectedTipEntryId: null, requestId: 'not-supported' },
      { sessionId: 'session', input: { text: 'Input' }, expectedTipEntryId: 'stale' },
    ]) expect(() => narrative.submit(invalid as SubmitInput)).toThrow();
    const append = vi.spyOn(services.sessions, 'beginRun');
    append.mockImplementationOnce(() => { throw new AppError('STORAGE_BUSY'); });
    expect(() => narrative.submit({ sessionId: 'session', input: { text: 'Input' }, expectedTipEntryId: null })).toThrow('STORAGE_BUSY');
    expect(history()).toEqual([]);
    expect(seen).toEqual([]);
    expect(stream).not.toHaveBeenCalled();
    expect((await submit().finished).event).toBe('run.completed');
  });

  it.each(['completed', 'provider_error', 'cancelled', 'server_shutdown'] as const)(
    'gives real assistant persistence failure precedence over %s without rolling back the user', async ending => {
      db.exec("CREATE TRIGGER fail_assistant BEFORE INSERT ON entries WHEN NEW.role='assistant' BEGIN SELECT RAISE(ABORT,'simulated assistant write failure'); END");
      if (ending === 'provider_error') script([text('半段'), failure('provider_error', '半段')]);
      const { accepted, finished } = submit();
      let stopped = false;
      events.subscribe('session', event => {
        if (event.event !== 'run.delta' || stopped) return;
        stopped = true;
        if (ending === 'cancelled') narrative.stop('session', accepted.runId, accepted.assistantEntryId);
        if (ending === 'server_shutdown') void narrative.shutdown();
      });
      expect(await finished).toMatchObject({ event: 'run.stopped', data: {
        stop_reason: 'message_persist_failed', savedMessageIds: [accepted.userEntryId], tipEntryId: accepted.userEntryId,
      } });
      expect(texts()).toEqual(['玩家输入']);
      expect(services.sessions.getRun('session', accepted.runId).messages).toHaveLength(1);
      expect(services.sessions.getContextActivation('session').ids).toBeNull();
      expect(seen.map(e => e.event)).not.toContain('session.context_activation.updated');
    },
  );

  it('blocks external appends during generation and keeps the run tip intact', async () => {
    let blocked: unknown;
    events.subscribe('session', event => {
      if (event.event !== 'run.delta' || blocked) return;
      try {
        seedMessage(services, 'session', {
          id: 'external', parentId: services.sessions.require('session').tipEntryId, runId: 'external-run', type: 'message', role: 'assistant',
          payload: { message: { role: 'assistant', content: '外部追加', timestamp: 1 } },
        });
      } catch (error) { blocked = error; }
    });
    const { accepted, finished } = submit();
    expect(await finished).toMatchObject({ event: 'run.completed', data: {
      savedMessageIds: [accepted.userEntryId, accepted.assistantEntryId], tipEntryId: accepted.assistantEntryId,
    } });
    expect(blocked).toMatchObject({ code: 'RUN_ALREADY_ACTIVE' });
    expect(texts()).toEqual(['玩家输入', '完整正文']);
    expect(services.sessions.getEntry('session', 'external')).toBeNull();
  });

  it('blocks deletion during generation and permits it after settlement', async () => {
    let blocked: unknown;
    events.subscribe('session', event => {
      if (event.event !== 'run.delta' || blocked) return;
      try { services.sessions.delete('session'); } catch (error) { blocked = error; }
    });
    const { accepted, finished } = submit();
    expect(await finished).toMatchObject({ event: 'run.completed', data: {
      savedMessageIds: [accepted.userEntryId, accepted.assistantEntryId], tipEntryId: accepted.assistantEntryId,
    } });
    expect(blocked).toMatchObject({ code: 'SESSION_WRITE_LOCKED' });
    expect(runUsage(accepted.runId)).toEqual(wireUsage(usage));
    expect(services.sessions.delete('session')).toBe(true);
  });
});

describe('cancellation, shutdown and observer isolation', () => {
  it('rejects concurrent runs in one session while allowing another session to finish', async () => {
    createSession('second');
    const held = deferred<void>();
    stream.mockImplementation(async function* (_model, messages) {
      yield { type: 'request_started' };
      if (messages.filter(message => message.role === 'user').at(-1)?.content === '等待') await held.promise;
      yield done('各自正文');
    });
    const first = submit('等待');
    expect(() => narrative.submit({
      sessionId: 'session', input: { text: '重复' }, expectedTipEntryId: first.accepted.userEntryId,
    })).toThrow('RUN_ALREADY_ACTIVE');
    expect((await submit('另一个会话', 'second').finished).event).toBe('run.completed');
    narrative.stop('session', first.accepted.runId, first.accepted.assistantEntryId);
    expect(await first.finished).toMatchObject({ event: 'run.stopped', data: { stop_reason: 'cancelled' } });
    held.resolve();
  });

  it('stops before execution without attempting a model request', async () => {
    const { accepted, finished } = submit();
    narrative.stop('session', accepted.runId, accepted.assistantEntryId);
    expect(await finished).toMatchObject({ event: 'run.stopped', data: { stop_reason: 'cancelled' } });
    expect(runUsage(accepted.runId)).toEqual(wireUsage(zeroUsage, 0));
    expect(stream).not.toHaveBeenCalled();
  });

  it('records an attempted request when synchronous cancellation precedes its queued request_started notification', async () => {
    let runId = '';
    stream.mockImplementation(async function* () {
      // Mirrors an SDK invocation that synchronously triggers shutdown/stop before the async yield is delivered.
      narrative.stop('session', runId, request.accepted.assistantEntryId);
      yield { type: 'request_started' };
      yield done('late');
    });
    const request = submit();
    runId = request.accepted.runId;
    expect(await request.finished).toMatchObject({ event: 'run.stopped', data: { stop_reason: 'cancelled' } });
    expect(runUsage(runId)).toEqual(wireUsage(null));
    expect(texts()).toEqual(['玩家输入']);
  });

  it('cancels an unresponsive first next and ignores its marker if it arrives after settlement', async () => {
    const held = deferred<void>(), waiting = deferred<void>();
    let resumed = false;
    stream.mockImplementation(async function* () {
      waiting.resolve();
      await held.promise;
      resumed = true;
      yield { type: 'request_started' };
      yield done('late');
    });
    const request = submit();
    await waiting.promise;
    narrative.stop('session', request.accepted.runId, request.accepted.assistantEntryId);
    expect(await request.finished).toMatchObject({ event: 'run.stopped', data: { stop_reason: 'cancelled' } });
    expect(runUsage(request.accepted.runId)).toEqual(wireUsage(zeroUsage, 0));
    const settled = structuredClone(seen);
    held.resolve();
    await vi.waitFor(() => expect(resumed).toBe(true));
    expect(seen).toEqual(settled);
    expect(texts()).toEqual(['玩家输入']);
  });

  it('saves partial reasoning and text when a delta observer cancels, without fetching another delta', async () => {
    let resumed = false;
    stream.mockImplementation(async function* () {
      yield { type: 'request_started' };
      yield { type: 'delta', delta: { content: '半段', reasoning_content: '公开思考' } };
      resumed = true;
      yield done('迟到结果');
    });
    const { accepted, finished } = submit();
    let stopped = false;
    events.subscribe('session', event => {
      if (event.event === 'run.delta' && !stopped) {
        stopped = true;
        narrative.stop('session', accepted.runId, accepted.assistantEntryId);
      }
    });
    expect(await finished).toMatchObject({ event: 'run.stopped', data: {
      stop_reason: 'cancelled', savedMessageIds: [accepted.userEntryId, accepted.assistantEntryId],
    } });
    expect(resumed).toBe(false);
    expect(history()[1]!.payload.message).toMatchObject(snapshot('半段', { reasoning_content: '公开思考' }));
    expect(storedMetrics(db, history()[1]!.runId).main!.requests[0]).not.toHaveProperty('status');
    expect(services.sessions.getRun('session', history()[0]!.runId)).toMatchObject({ status: 'stopped', stopReason: 'cancelled' });
    expect(finalMessage()).toMatchObject({ snapshot: snapshot('半段', { reasoning_content: '公开思考' }) });
    expect(finalMessage()).not.toHaveProperty('finish_reason');
    expect(runUsage(accepted.runId)).toEqual(wireUsage(null));
    expect(() => narrative.stop('session', accepted.runId, accepted.assistantEntryId)).toThrow('RUN_NOT_FOUND');
  });

  it('cancels a hung credential lookup without waiting for or using its late secret', async () => {
    const held = deferred<string | null>();
    const get = vi.spyOn(services.credentials, 'get').mockReturnValue(held.promise);
    const { accepted, finished } = submit();
    await vi.waitFor(() => expect(get).toHaveBeenCalledOnce());
    expect(() => narrative.stop('session', 'different-run', accepted.assistantEntryId)).toThrow('RUN_NOT_FOUND');
    narrative.stop('session', accepted.runId, accepted.assistantEntryId);
    expect(await finished).toMatchObject({ event: 'run.stopped', data: {
      stop_reason: 'cancelled', savedMessageIds: [accepted.userEntryId], tipEntryId: accepted.userEntryId,
    } });
    held.resolve('late-private-secret');
    await Promise.resolve();
    expect(stream).not.toHaveBeenCalled();
    expect(runUsage(accepted.runId)).toEqual(wireUsage(zeroUsage, 0));
  });

  it('retains the first cancellation reason if shutdown follows user cancellation', async () => {
    const { accepted, finished } = submit();
    narrative.stop('session', accepted.runId, accepted.assistantEntryId);
    await narrative.shutdown();
    expect(await finished).toMatchObject({ event: 'run.stopped', data: { stop_reason: 'cancelled' } });
  });

  it('settles before shutdown resolves and discards late provider output and usage', async () => {
    const held = deferred<void>(), waiting = deferred<void>();
    stream.mockImplementation(async function* () {
      yield { type: 'request_started' };
      yield text('关机前正文');
      waiting.resolve();
      await held.promise;
      yield done('迟到输出', { usage: { ...usage, totalTokens: 999 } });
    });
    const { accepted, finished } = submit();
    await waiting.promise;
    const closing = narrative.shutdown();
    expect(narrative.shutdown()).toBe(closing);
    expect(() => narrative.submit({
      sessionId: 'session', input: { text: '关闭后的输入' }, expectedTipEntryId: accepted.userEntryId,
    })).toThrow('SERVER_SHUTTING_DOWN');
    await closing;
    expect(seen.at(-1)).toMatchObject({ event: 'run.stopped', data: { stop_reason: 'server_shutdown' } });
    expect(services.sessions.getEntry('session', accepted.assistantEntryId)).not.toBeNull();
    expect(await finished).toMatchObject({ event: 'run.stopped', data: {
      stop_reason: 'server_shutdown', savedMessageIds: [accepted.userEntryId, accepted.assistantEntryId],
    } });
    expect(texts()).toEqual(['玩家输入', '关机前正文']);
    expect(runUsage(accepted.runId)).toEqual(wireUsage(null));
    const saved = structuredClone(seen);
    const append = vi.spyOn(services.sessions, 'beginRun');
    const appendAssistant = vi.spyOn(services.sessions, 'settleRun');
    held.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(append).not.toHaveBeenCalled();
    expect(appendAssistant).not.toHaveBeenCalled();
    expect(seen).toEqual(saved);
    expect(finalMessage()).not.toHaveProperty('finish_reason');
  });

  it('waits for settlement when shutdown is requested synchronously from run.created', async () => {
    let closing: Promise<void> | undefined;
    const created = deferred<void>();
    events.subscribe('session', event => {
      if (event.event === 'run.created') {
        closing = narrative.shutdown();
        created.resolve();
      }
    });
    const { accepted, finished } = submit();
    await created.promise;
    await closing;
    expect(seen.at(-1)).toMatchObject({ event: 'run.stopped', data: { stop_reason: 'server_shutdown' } });
    expect(runUsage(accepted.runId)).toEqual(wireUsage(zeroUsage, 0));
    expect(texts()).toEqual(['玩家输入']);
    expect((await finished).event).toBe('run.stopped');
  });

  it('does not confuse a finished model message with a run cancelled before saving it', async () => {
    const { accepted, finished } = submit();
    events.subscribe('session', event => {
      if (event.event === 'run.delta' && (event as Extract<NarrativeEvent, { event: 'run.delta' }>).data.messages[0].snapshot) {
        narrative.stop('session', accepted.runId, accepted.assistantEntryId);
      }
    });
    expect(await finished).toMatchObject({ event: 'run.stopped', data: { stop_reason: 'cancelled' } });
    expect(finalMessage()?.finish_reason).toBe('stop');
    expect(runUsage(accepted.runId)).toEqual(wireUsage(usage));
    expect(storedMetrics(db, history()[1]!.runId).main!.requests[0]).not.toHaveProperty('status');
    expect(services.sessions.getRun('session', history()[0]!.runId)).toMatchObject({ status: 'stopped', stopReason: 'cancelled' });
  });

  it('isolates throwing observers and their mutation of final snapshot data from persistence', async () => {
    events.subscribe('session', () => { throw new Error('broken observer'); });
    events.subscribe('session', event => {
      if (event.event !== 'run.delta') return;
      const message = (event as Extract<NarrativeEvent, { event: 'run.delta' }>).data.messages[0];
      if (message.snapshot) message.snapshot.content = 'observer mutation';
    });
    expect((await submit().finished).event).toBe('run.completed');
    expect(texts()).toEqual(['玩家输入', '完整正文']);
  });

  it('releases admission before usage and terminal observers, and permits immediate next-turn submission', async () => {
    const next = deferred<NarrativeTerminalEvent>();
    let firstRunId = '', noActiveAtUsage = false;
    events.subscribe('session', event => {
      if (event.data.runId !== firstRunId) return;
      if (event.event === 'run.usage') {
        try { narrative.stop('session', firstRunId, first.accepted.assistantEntryId); }
        catch (error) { noActiveAtUsage = error instanceof AppError && error.code === 'RUN_NOT_FOUND'; }
      }
      if (event.event === 'run.completed') void submit('紧接下一轮').finished.then(next.resolve);
    });
    const first = submit();
    firstRunId = first.accepted.runId;
    await first.finished;
    expect((await next.promise).event).toBe('run.completed');
    expect(noActiveAtUsage).toBe(true);
    expect(texts()).toEqual(['玩家输入', '完整正文', '紧接下一轮', '完整正文']);
  });
});

describe('queryable narrative results', () => {
  it('uses the live preset binding on send and regeneration, preserving the in-flight model and explicit overrides', async () => {
    const original = services.models.require('model');
    services.models.create({id:'second', name:'Second', providerId:original.providerId, modelId:original.modelId, credentialRef:original.credentialRef});
    services.presets.update('preset', {apiModelConfigId:'model'});
    services.sessions.update('session', {runtimeConfig:{apiModelConfigId:null}});
    const first = submit();
    services.presets.update('preset', {apiModelConfigId:'second'});
    await first.finished;
    const stored = () => storedMetrics(db, first.accepted.runId).main?.context?.apiModelConfigId;
    expect(stored()).toBe('model');
    expect(narrative.usage('session').latestContext?.stale).toBe(true);
    const regenerate = () => narrative.regenerate('session');
    services.presets.update('preset', {apiModelConfigId:null});
    expect(regenerate).toThrow('NARRATIVE_MODEL_NOT_CONFIGURED');
    expect(services.sessions.require('session').tipEntryId).toBe(first.accepted.assistantEntryId);
    services.presets.update('preset', {apiModelConfigId:'second'});
    const finished = terminal();
    regenerate();
    await finished;
    expect(stored()).toBe('second');
    expect(narrative.usage('session').latestContext?.stale).toBe(false);
    expect(services.sessions.require('session').runtimeConfig.apiModelConfigId).toBeNull();
    services.sessions.update('session', {runtimeConfig:{apiModelConfigId:'model'}});
    const explicit = submit();
    await explicit.finished;
    expect(storedMetrics(db, explicit.accepted.runId).main?.context?.apiModelConfigId).toBe('model');
  });

  it('exposes active state then a durable outcome without in-memory text snapshots', async () => {
    const { accepted, finished } = submit();
    expect(narrative.list('session').activeRunId).toBe(accepted.runId);
    expect(narrative.list('session').items.find(item => item.id === accepted.runId)!).toMatchObject({ status: 'running', messages: [{ id: accepted.userEntryId }] });
    await finished;
    expect(narrative.list('session').activeRunId).toBeNull();
    expect(narrative.list('session').items.find(item => item.id === accepted.runId)!).toMatchObject({ status: 'completed', finishedAt: expect.any(Number) });
    expect(services.sessions.getRun('session', history()[0]!.runId)).toMatchObject({ status: 'completed' });
    expect(storedMetrics(db, history()[1]!.runId).main!.requests[0]).toMatchObject({ provider: model.providerId, modelId: model.modelId });
    expect(storedMetrics(db, history()[1]!.runId).main!.requests[0]).not.toHaveProperty('status');
    const context = storedMetrics(db, history()[1]!.runId).main!.context!;
    expect(context).toMatchObject({ requestId: storedMetrics(db, history()[1]!.runId).main!.requests[0]!.requestId,
      apiModelConfigId: 'model', contextWindowTokens: model.contextWindow });
    expect(context.contextComposition.historyBytes).toBeGreaterThan(0);
    expect(narrative.usage('session')).toEqual({ knownUsage: usage, recordedRequestCount: 1, unknownUsageRequestCount: 0,
      latestContext: { inputTokens: usage.inputTokens, contextWindowTokens: model.contextWindow, modelId: model.modelId,
        stale: false, contextComposition: context.contextComposition } });
    const reloaded = createNarrativeUsecases({ ...services, events, transaction: bindTransaction(db), modelClient: { resolve: resolveModel, assertMessageOrder: vi.fn(), stream } });
    expect(reloaded.list('session').items.find(item => item.id === accepted.runId)!.status).toBe('completed');
  });

  it('records preparation failure on the run without creating an assistant or request metrics', async () => {
    resolveModel.mockImplementationOnce(() => { throw new AppError('MODEL_NOT_FOUND'); });
    const { accepted, finished } = submit();
    await finished;
    expect(narrative.list('session').items.find(item => item.id === accepted.runId)!).toMatchObject({
      status: 'stopped', stopReason: 'model_not_found', messages: [{ id: accepted.userEntryId }],
    });
    expect(narrative.usage('session').recordedRequestCount).toBe(0);
  });

  it('saves partial output and a cancellation outcome before publishing the terminal event', async () => {
    script([text('半截'), done('不应读取')]);
    const { accepted, finished } = submit();
    let stopped = false;
    let observed: unknown;
    events.subscribe('session', event => {
      if (event.event === 'run.delta' && !stopped) {
        stopped = true; narrative.stop('session', accepted.runId, accepted.assistantEntryId);
      }
      if (event.event === 'run.stopped') observed = narrative.list('session').items.find(item => item.id === accepted.runId)!;
    });
    await finished;
    expect(observed).toMatchObject({ status: 'stopped', stopReason: 'cancelled' });
    const after = narrative.list('session', { limit: 1 });
    expect(after.items).toHaveLength(1);
    expect(after.items[0]!.messages.map(entry => entry.status)).toEqual(['complete', 'partial']);
    expect(texts()).toEqual(['玩家输入', '半截']);
  });

  it('rolls back the assistant and commits a minimal stopped outcome after settlement failure', async () => {
    vi.spyOn(services.sessions, 'settleRun').mockImplementationOnce(() => { throw new AppError('STORAGE_BUSY'); });
    const { accepted, finished } = submit();
    expect(await finished).toMatchObject({ event: 'run.stopped', data: { stop_reason: 'message_persist_failed' } });
    expect(texts()).toEqual(['玩家输入']);
    expect(narrative.list('session').items.find(item => item.id === accepted.runId)!.status).toBe('stopped');
    expect(history()[0]!.extData).toEqual({});
  });
});


function readLogs(runId?: string) {
  return logLines.map(line => {
    expect(line).not.toMatch(/[\r\n\u2028\u2029]/u);
    const match = /^\[[^\]]+\] \[([^\]]+)\] \[(.*)\]$/u.exec(line);
    if (!match) throw new Error('Invalid run log: ' + line);
    return { event: match[1]!, data: JSON.parse(match[2]!) as Record<string, unknown> };
  }).filter(item => runId === undefined || item.data.runId === runId);
}

describe('run diagnostic logs', () => {
  it('records the complete run in order without delta or a duplicate model-input log', async () => {
    stream.mockImplementation(async function* (_model, messages, options) {
      options.onDiagnostic?.({ type: 'request', source: 'provider_payload',
        data: { model: 'story-model', messages, apiKey: 'private-test-secret' } });
      yield { type: 'request_started' };
      yield text('完整');
      options.onDiagnostic?.({ type: 'response', source: 'sdk_message',
        data: { role: 'assistant', content: [{ type: 'text', text: '完整正文' }], usage: { input: 20, output: 5 } } });
      yield done();
    });
    const { accepted, finished } = submit('第一行\n第二行');
    const terminalEvent = await finished;
    const logs = readLogs(accepted.runId);
    expect(logs.map(item => item.event)).toEqual([
      'run.created', 'context.completed', 'model.request', 'model.response',
      'session.context_activation.updated', 'run.usage', 'run.completed',
    ]);
    expect(logs[0]!.data).toMatchObject({ runId: accepted.runId, sessionId: 'session',
      messages: [{ content: '第一行\n第二行' }] });
    expect(logs.find(item => item.event === 'context.completed')!.data).toMatchObject({
      nodes: expect.any(Array), characters: expect.any(Array), lore: expect.any(Array),
    });
    expect(JSON.stringify(logs.find(item => item.event === 'context.completed'))).not.toContain('第一行');
    expect(logs.find(item => item.event === 'model.request')!.data).toMatchObject({
      purpose: 'narrative', provider: model.providerId, model: model.modelId, source: 'provider_payload',
      raw: { messages: expect.any(Array) },
    });
    expect(logs.find(item => item.event === 'model.response')!.data).toMatchObject({
      purpose: 'narrative', source: 'sdk_message',
      raw: { content: [{ type: 'text', text: '完整正文' }], usage: { input: 20, output: 5 } },
    });
    expect(logs.find(item => item.event === 'run.usage')!.data).toEqual(
      seen.find(item => item.event === 'run.usage')!.data);
    expect(logs.at(-1)!.data).toEqual(terminalEvent.data);
    expect(logLines.join('\n')).not.toContain('private-test-secret');
  });

  it('logs accepted creation before an immediate stop and includes the actual stopped result', async () => {
    const { accepted, finished } = submit('立即停止');
    narrative.stop('session', accepted.runId, accepted.assistantEntryId);
    const terminalEvent = await finished;
    const logs = readLogs(accepted.runId);
    expect(logs.slice(0, 2).map(item => item.event)).toEqual(['run.created', 'run.stop_requested']);
    expect(logs.at(-1)).toEqual({ event: 'run.stopped', data: terminalEvent.data });
    expect(logs.filter(item => item.event === 'run.usage')).toHaveLength(1);
    expect(logs.some(item => item.event === 'postprocess.started')).toBe(false);
    expect(stream).not.toHaveBeenCalled();
  });

  it('records context failure without claiming a completed build or model request', async () => {
    resolveModel.mockImplementation(() => { throw new AppError('MODEL_NOT_FOUND'); });
    const { accepted, finished } = submit();
    expect((await finished).event).toBe('run.stopped');
    const logs = readLogs(accepted.runId);
    expect(logs.map(item => item.event)).toEqual(['run.created', 'context.failed', 'run.usage', 'run.stopped']);
    expect(logs[1]!.data).toMatchObject({ failure: { code: 'MODEL_NOT_FOUND' } });
  });

  it('keeps persistence, usage and completion intact when the log writer throws', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => { throw new Error('log writer unavailable'); });
    const { accepted, finished } = submit();
    expect((await finished).event).toBe('run.completed');
    expect(history().map(entry => entry.id)).toEqual([accepted.userEntryId, accepted.assistantEntryId]);
    expect(runUsage(accepted.runId)).toEqual(wireUsage(usage));
  });
});

// Inject the disposition at the storage boundary so every published reason is checked independently of provider error mapping.
it.each([
  'cancelled','server_shutdown','provider_aborted','provider_error','provider_context_window_exceeded',
  'model_not_found','model_capability_unsupported','credential_not_configured','credential_unavailable',
  'context_budget_exceeded','invalid_context','output_limit_reached','output_incomplete','model_output_invalid',
  'tool_execution_unsupported','summary_capacity_exceeded','summary_failed','message_persist_failed',
  'tip_conflict','session_deleted','internal_error',
] as const)('preserves %s from the committed receipt through event, list and detail', async reason => {
  const settle = services.sessions.settleRun.bind(services.sessions);
  vi.spyOn(services.sessions,'settleRun').mockImplementationOnce((sessionId,runId,assistantId,_reason,_reply,_output,metrics,permit) =>
    settle(sessionId,runId,assistantId,reason,null,null,metrics,permit));
  // Stop before any capability is prepared.
  resolveModel.mockImplementationOnce(() => { throw new AppError('MODEL_NOT_FOUND'); });
  const {accepted,finished} = submit();
  expect(await finished).toMatchObject({event:'run.stopped',data:{stop_reason:reason,savedMessageIds:[accepted.userEntryId]}});
  const run = narrative.get('session',accepted.runId);
  expect(narrative.list('session').items[0]).toEqual(run);
  expect(run).toMatchObject({status:'stopped',stopReason:reason,assistantEntryId:accepted.assistantEntryId,
    messages:[{id:accepted.userEntryId,status:'complete'}],usage:runUsage(accepted.runId)});
});

async function installActions() {
  await services.plugins.initialize();
  services.plugins.enable('sillyrealms/character-sprite', false);
}

describe('imported action suggestions', () => {
  it('splits all body projections, emits once and replaces data on a failed regeneration', async () => {
    await installActions();
    expect(services.plugins.list()[0]).toMatchObject({id:'sillyrealms/action-suggestions',enabled:true});
    const raw = '面来了<sr_ext_actions>["尝一口"]</sr_ext_actions>。';
    stream.mockImplementationOnce(async function* () {
      yield {type:'request_started'};
      for (const char of raw) yield text(char);
      yield done(raw);
    });
    const first = submit();
    await first.finished;
    await services.plugins.drainOutput();
    const plugins = createPluginUsecases(services, bindTransaction(db));
    const saved = () => plugins.queryRunData('sillyrealms/action-suggestions', 'session', first.accepted.runId);
    expect(saved()).toEqual({runId:first.accepted.runId,dataVersion:1,data:{items:['尝一口']}});
    const emitted = seen.filter(event=>String(event.event)==='plugin:sillyrealms/action-suggestions');
    expect(emitted).toHaveLength(1);
    expect(emitted[0]?.data).toMatchObject({assistantEntryId:first.accepted.assistantEntryId,name:'actions.ready',payload:{items:['尝一口']}});
    expect(texts().at(-1)).toBe('面来了。');
    const output = seen.filter(event=>event.event==='run.delta').flatMap(event=>event.data.messages);
    expect(output.map(m=>m.delta.content ?? '').join('')).toBe('面来了。');
    expect(output.at(-1)?.snapshot?.content).toBe('面来了。');
    const end = terminal();
    stream.mockImplementationOnce(async function* () {
      yield {type:'request_started'};
      yield failure('provider_error', '<sr_ext_actions>["坏"]');
    });
    const next = narrative.regenerate('session');
    expect(next.runId).toBe(first.accepted.runId);
    expect(next.assistantEntryId).not.toBe(first.accepted.assistantEntryId);
    expect(saved()).toBeNull();
    expect((await end).event).toBe('run.stopped');
    expect(saved()).toBeNull();
  });
});

it('appends the configured action instruction to the current rendered input and restores examples on the latest assistant', async () => {
  services.sessions.createOpening('session', 'opening-run', {
    id: 'opening-message', parentId: null, timestamp: 1, payload: {message: {role: 'assistant', content: '开门迎客。', timestamp: 1}},
  });
  await installActions();
  const plugin = 'sillyrealms/action-suggestions';
  script([done('一轮普通正文')]);
  async function send() {
    const run = submit();
    expect((await run.finished).event).toBe('run.completed');
    return stream.mock.calls.at(-1)![1];
  }
  const custom = ['先问“为什么”', '检查 </sr_ext_actions> 标记'];
  services.plugins.setValue(plugin, 'formatExample.2', custom);
  for (const limit of [1, 2, 3, 4, 5]) {
    services.plugins.setValue(plugin, 'maxItems', limit);
    const request = await send();
    const effective = Math.min(limit, 4);
    const users = request.filter(m => m.role === 'user');
    expect(users.at(-1)?.content).toMatch(/^玩家输入\n请.*<sr_ext_actions>.*<\/sr_ext_actions>.*JSON 字符串数组/);
    expect(users.at(-1)?.content).toContain('最多 ' + effective + ' 条');
    expect(users.slice(0,-1).every(m => m.content === '玩家输入')).toBe(true);
    const lines = services.plugins.getValue(plugin, 'formatExample.' + effective);
    expect(lines).toHaveLength(effective);
    if (limit === 2) expect(lines).toEqual(custom);
    const assistants = request.filter(m => m.role === 'assistant');
    const [body, block] = assistants.at(-1)!.content.split('\n\n');
    expect(body).toBe(limit === 1 ? '开门迎客。' : '一轮普通正文');
    expect(JSON.parse(block!.match(/^<sr_ext_actions>(.*)<\/sr_ext_actions>$/)![1]!)).toEqual(lines);
    expect(assistants.slice(0, -1).every(m => !m.content.includes('sr_ext_actions'))).toBe(true);
  }
  services.plugins.setValue(plugin, 'maxItems', 1);
  services.plugins.setValue(plugin, 'formatExample.1', []);
  const request = await send();
  expect(request.filter(m => m.role === 'assistant').every(m => !m.content.includes('sr_ext_actions'))).toBe(true);
  expect(request.at(-1)?.content).toContain('最多 1 条');
  expect(texts()).toContain('开门迎客。');
  expect(texts().every(content => !content.includes('sr_ext_actions'))).toBe(true);
  expect(db.prepare('SELECT run_id FROM plugin_run_data').all()).toEqual([]);
  expect(seen.some(event => String(event.event) === 'plugin:' + plugin)).toBe(false);
});

it('keeps suggestions already present in the author opening', async () => {
  await installActions();
  const content = '开门迎客。\n\n<sr_ext_actions>["端茶"]</sr_ext_actions>';
  services.sessions.createOpening('session', 'opening-run', {
    id: 'opening-message', parentId: null, timestamp: 1, payload: {message: {role: 'assistant', content, timestamp: 1}},
  });
  expect((await submit().finished).event).toBe('run.completed');
  const request = stream.mock.calls[0]![1];
  expect(request.filter(m => m.role === 'assistant').map(m => m.content)).toEqual([content]);
  expect(request.at(-1)?.content).toMatch(/^玩家输入\n请.*最多 3 条/);
});

it('uses committed suggestions in the next context and preserves public text on explicit stop', async()=>{
  await installActions();
  const id='sillyrealms/action-suggestions';
  services.plugins.configureAudit(id,true);
  stream.mockImplementationOnce(async function*(){
    yield {type:'request_started'};
    yield done('面好了。<sr_ext_actions>["尝一口"]</sr_ext_actions>');
  });
  const first=submit();
  await first.finished;
  await services.plugins.drainOutput();
  const partial=deferred<void>();
  const release=deferred<void>();
  let messages:readonly {content:string}[]=[];
  stream.mockImplementationOnce(async function*(_model,request){
    messages=request;
    yield {type:'request_started'};
    yield text('尝了一口。<sr_ext_actions>["没写完');
    partial.resolve();
    await release.promise;
  });
  const second=submit('我尝一口');
  await partial.promise;
  try {
    expect(messages.some(m=>m.content.includes('<sr_ext_actions>["尝一口"]</sr_ext_actions>'))).toBe(true);
    narrative.stop('session',second.accepted.runId,second.accepted.assistantEntryId);
    expect((await second.finished).event).toBe('run.stopped');
  } finally { release.resolve(); }
  expect(texts().at(-1)).toBe('尝了一口。');
  expect(db.prepare('SELECT run_id FROM plugin_run_data').all()).toEqual([{run_id:first.accepted.runId}]);
  await new Promise<void>(resolve=>setImmediate(resolve));
  const audit=db.prepare("SELECT hook_result,summary_json FROM plugin_hook_audit WHERE run_id=? AND hook='context:afterRender'").get(second.accepted.runId);
  expect(audit?.hook_result).toBe('accepted');
  expect(JSON.parse(String(audit?.summary_json))).toMatchObject({deliveredNodeIds:expect.arrayContaining(['context']),
    changes:[{nodeId:'userInput',before:'我尝一口',after:expect.stringMatching(/^我尝一口\n请/)},
      {nodeId:'context',before:'面好了。',after:'面好了。\n\n<sr_ext_actions>["尝一口"]</sr_ext_actions>'}]});
});

it('rejects a hidden-only reply without creating an assistant entry or running output hooks',async()=>{
  await installActions();
  script([done('<sr_ext_actions>["坐下"]</sr_ext_actions>')]);
  const run=submit();
  const end=await run.finished;
  expect(end).toMatchObject({event:'run.stopped',data:{stop_reason:'model_output_invalid'}});
  await services.plugins.drainOutput();
  expect(end.data.savedMessageIds).not.toContain(run.accepted.assistantEntryId);
  expect(db.prepare('SELECT data_json FROM plugin_run_data WHERE run_id=?').get(run.accepted.runId)).toBeUndefined();
});

describe('built-in narrative run state', () => {
  const target = { scope: 'run', sessionId: 'session' } as const;
  const block = (amount: number) => '<sr_ext_state>{"path":"收支账","value":' + amount + '}</sr_ext_state>';
  beforeEach(() => {
    services.worlds.update('world', { stateDefinition: { run: [
      { id: '收支账', type: 'number', description: '累计实收', value: 12, min: 0 },
    ] } });
    services.sessions.createOpening('session', 'opening-run', {
      id: 'opening', parentId: null, timestamp: 1, payload: { message: { role: 'assistant', content: '开门。', timestamp: 1 } },
    }, [{ id: '收支账', value: 12 }]);
  });

  it('settles a model update to a single dish on a restaurant order', async () => {
    const id = '饭馆营业', path = '饭馆营业.客单[0].菜饭[1].待上';
    const value = {客单:[{菜饭:[{待上:2}, {待上:1}]}]};
    services.worlds.update('world', {stateDefinition:{run:[{id, type:'json', value, description:'营业',
      rules:{'饭馆营业.客单[].菜饭[].待上':'这道菜待上的份数'}}]}});
    services.sessions.setRunState('session', 'opening-run', [{id, value}]);
    script([done('菜上齐了。<sr_ext_state>' + JSON.stringify({path, value:0}) + '</sr_ext_state>')]);
    const run = submit('上菜');
    expect((await run.finished).event).toBe('run.completed');
    const api = createStateUsecase({...services, transaction:bindTransaction(db), events});
    expect(api.query(target, [path])).toEqual([{path, value:0}]);
    expect(api.query({...target, runId:'opening-run'}, [path])).toEqual([{path, value:1}]);
    expect(finalMessage()?.snapshot?.content).toBe('菜上齐了。');
  });

  it.each([false, true])('projects state and commits a single snapshot with actions installed = %s', async installed => {
    if (installed) await installActions();
    const api = createStateUsecase({ ...services, transaction: bindTransaction(db), events });
    const observed: unknown[] = [];
    events.subscribe('session', event => {
      if (event.event !== 'state.changed') return;
      services.cache.assertStateWrite('session');
      observed.push({ data: event.data, rows: api.query(target) });
    });
    const actions = installed ? '<sr_ext_actions>["清点钱匣"]</sr_ext_actions>' : '';
    const raw = '收款。<sr_ext_state>\n{"path":"收支账","value":20}\n{"path":"收支账","value":-1}\n</sr_ext_state>'
      + actions + block(18) + '<sr_ext_state>{"path":"收支账","value":30}';
    script([...Array.from(raw, text), done(raw)]);
    const { accepted, finished } = submit('付八文');
    expect(api.query(target)).toEqual([{ path: '收支账', value: 12 }]);
    expect(() => api.update(target, [])).toThrow('STATE_WRITE_LOCKED');
    expect((await finished).event).toBe('run.completed');
    const prompt = stream.mock.calls[0]![1].find(message => message.role === 'user')!.content;
    const [before, after] = prompt.split('\n\n' + MODEL_STATE_PROMPT);
    expect(after).toBe('');
    if (installed) expect(before).toMatch(/^付八文\n.*<sr_ext_actions>/u);
    else expect(before).toBe('付八文');
    expect(texts()).toEqual(['开门。', '付八文', '收款。']);
    expect(deltas().map(event => event.data.messages[0]?.delta.content ?? '').join('')).toBe('收款。');
    expect(finalMessage()?.snapshot?.content).toBe('收款。');
    expect(observed).toEqual([{ data: { scope: 'run', path: '', value: { 收支账: 18 } }, rows: [{ path: '收支账', value: 18 }] }]);
    expect(readLogs(accepted.runId).find(entry => entry.event === 'state_update.result')?.data)
      .toMatchObject({ status: 'partial_success', accepted: 2, issues: [{ block: 1, line: 3 }] });
    await services.plugins.drainOutput();
    expect(db.prepare('SELECT plugin_id FROM plugin_run_data').all()).toEqual(installed ? [{ plugin_id: 'sillyrealms/action-suggestions' }] : []);
    expect(api.query({ ...target, runId: 'opening-run' })).toEqual([{ path: '收支账', value: 12 }]);

    api.update(target, [{ path: '收支账', value: 21 }]);
    script([done('次日。')]);
    const next = submit('次日');
    expect((await next.finished).event).toBe('run.completed');
    expect(api.query(target)).toEqual([{ path: '收支账', value: 21 }]);
    expect(readLogs(next.accepted.runId).find(entry => entry.event === 'state_update.result')?.data).toMatchObject({ status: 'no_updates' });
    api.update({ ...target, runId: accepted.runId }, [{ path: '收支账', value: 25 }]);
    expect(api.query(target)).toEqual([{ path: '收支账', value: 21 }]);
    const end = terminal();
    narrative.regenerate('session');
    expect((await end).event).toBe('run.completed');
    expect(api.query(target)).toEqual([{ path: '收支账', value: 25 }]);
    expect(stream.mock.calls.at(-1)![1].filter(m => m.content.includes(MODEL_STATE_PROMPT))).toHaveLength(1);
  });

  it('keeps a plugin match from authorizing a platform write when the input protocol was omitted', async () => {
    const freeze = services.plugins.freeze.bind(services.plugins);
    const matched: string[] = [];
    vi.spyOn(services.plugins, 'freeze').mockImplementation((...args) => {
      const attempt = freeze(...args);
      return { ...attempt, hasContextListener: true, async afterRender(nodes, input) {
        await attempt.afterRender(nodes, input);
        nodes.get('userInput')!.messages[0]!.message.content = '';
      }, notifyOutput(raw) {
        matched.push(raw);
        attempt.notifyOutput(raw);
      } };

    });
    script([done('掌柜合上钱匣。' + block(20))]);
    const { accepted, finished } = submit();
    expect((await finished).event).toBe('run.completed');
    expect(matched).toEqual(['掌柜合上钱匣。' + block(20)]);
    expect(stream.mock.calls[0]![1].some(message => message.content.includes(MODEL_STATE_PROMPT))).toBe(false);
    expect(texts().at(-1)).toBe('掌柜合上钱匣。');
    expect(services.state.requireRun('session', accepted.runId)).toEqual([{ id: '收支账', value: 12 }]);
  });

  it.each(['state only', 'reasoning only', 'output limit', 'late cancel', 'commit failure'])('preserves inherited state on %s', async kind => {
    const raw = (['state only', 'reasoning only'].includes(kind) ? '' : '收款。') + block(20);
    if (kind === 'commit failure') db.exec(`CREATE TRIGGER reject_state BEFORE UPDATE OF state ON runs
      WHEN NEW.status='completed' BEGIN SELECT RAISE(ABORT,'rejected'); END`);
    if (kind === 'late cancel') events.subscribe('session', event => {
      if (event.event !== 'run.delta') return;
      const { data } = event as Extract<NarrativeEvent, { event: 'run.delta' }>;
      if (data.messages[0]?.finish_reason) narrative.stop('session', data.runId, data.assistantEntryId);
    });
    script([done(raw, { finishReason: kind === 'output limit' ? 'length' : 'stop',
      snapshot: snapshot(raw, { reasoning_content: kind === 'reasoning only' ? '内部判断' : '' }) })]);
    const { accepted, finished } = submit();
    const end = await finished;
    const reasons: Record<string, string> = { 'state only': 'model_output_invalid', 'output limit': 'output_limit_reached',
      'late cancel': 'cancelled', 'commit failure': 'message_persist_failed' };
    if (kind === 'reasoning only') expect(end.event).toBe('run.completed');
    else expect(end).toMatchObject({ event: 'run.stopped', data: { stop_reason: reasons[kind] } });
    expect(services.state.requireRun('session', accepted.runId)).toEqual([{ id: '收支账', value: 12 }]);
    expect(seen.filter(event => String(event.event) === 'state.changed')).toHaveLength(0);
    expect(readLogs(accepted.runId).some(entry => entry.event === 'state_update.result')).toBe(false);
    if (kind === 'commit failure') expect(texts()).toEqual(['开门。', '玩家输入']);
  });
});

describe('chronological material entries', () => {
  function materials() {
    const load = {mode:'on_mention', keywords:['灯塔']};
    services.worlds.update('world', {
      characters:[
        {id:'traveler',name:'Traveler',user_selectable:true},
        {id:'keeper',name:'守塔人',load,prompt:'守塔人替 <%- user.name %> 保管钥匙。'},
      ],
      lorebook:{entries:[
        {id:'tower', title:'灯塔', load, prompt:'暗号是白帆。'},
        {id:'blank', load, prompt:'<% /* empty */ %>'},
        {id:'sail', load:{mode:'on_mention',keywords:['白帆']}, prompt:'港口资料'},
      ]},
    });
  }
  const rows = () => db.prepare('SELECT type,role,material_id FROM entries ORDER BY seq').all();
  const loaded = () => rows().filter(row => row.type === 'material').map(row => row.material_id);
  const request = () => stream.mock.calls.at(-1)![1].map(message => message.content);

  it('replays in storage order, deduplicates retained IDs, and recomputes activation from dialogue', async () => {
    materials();
    const first = submit('去灯塔');
    expect((await first.finished).event).toBe('run.completed');
    expect(request()).toEqual(['去灯塔','【世界书 · 灯塔】\n暗号是白帆。','【角色 · 守塔人】\n守塔人替 Traveler 保管钥匙。']);
    expect(rows().map(row=>row.role)).toEqual(['user','lorebook','character','assistant']);
    expect(narrative.list('session').items[0]!.messages.map(m=>m.role)).toEqual(['user','assistant']);
    expect(services.sessions.getContextActivation('session').ids).toEqual({characters:['traveler','keeper'],lorebook:['tower','blank']});

    const end = terminal();
    const retry = narrative.regenerate('session');
    await end;
    expect(retry.runId).toBe(first.accepted.runId);
    expect(retry.userEntryId).toBe(first.accepted.userEntryId);
    expect(retry.assistantEntryId).not.toBe(first.accepted.assistantEntryId);
    expect(retry.deletedMessageIds).toEqual([first.accepted.assistantEntryId]);
    expect(loaded()).toEqual(['tower','keeper']);

    await submit('再去灯塔').finished;
    expect(loaded()).toEqual(['tower','keeper']);
    expect(request().filter(text=>text.startsWith('【世界书'))).toHaveLength(1);
    expect(services.sessions.getContextActivation('session').ids?.lorebook).toEqual(['tower','blank']);
    await submit('回家').finished;
    expect(services.sessions.getContextActivation('session').ids).toEqual({characters:['traveler'],lorebook:[]});
    expect(request()).toContain('【世界书 · 灯塔】\n暗号是白帆。');
  });

  it('reinstates a match when sliding removes its owning Run', async () => {
    materials();
    script([done('x'.repeat(2500))]);
    await submit('去灯塔').finished;
    const preset = services.presets.require('preset');
    preset.config.contextStrategy.strategy='sliding_window';
    preset.config.contextStrategy.maxContextTokens=300;
    services.presets.update('preset',{config:preset.config});
    script([done('到了')]);
    const second = submit('再去灯塔');
    await second.finished;
    expect(request()).toEqual(['再去灯塔','【世界书 · 灯塔】\n暗号是白帆。','【角色 · 守塔人】\n守塔人替 Traveler 保管钥匙。']);
    expect(loaded()).toEqual(['tower','keeper','tower','keeper']);
  });

  it('summarizes real dialogue, reloading identical matched material after its Run leaves the window', async () => {
    materials();
    script([done('x'.repeat(6000))]);
    const old = submit('去灯塔');
    await old.finished;
    script([done('吃好了')]);
    await submit('吃饭').finished;
    await submit('喝茶').finished;
    const preset = services.presets.require('preset');
    preset.config.contextStrategy.maxContextTokens = 1500;
    services.presets.update('preset', {config:preset.config});
    script([done('摘要或回复')]);
    const current = submit('再去灯塔');
    expect((await current.finished).event).toBe('run.completed');
    const source = JSON.parse(stream.mock.calls.at(-2)![1][1]!.content);
    expect(source.messages).toEqual([{role:'user',content:'去灯塔'}, {role:'assistant',content:'x'.repeat(6000)}]);
    expect(request()[0]).toBe('摘要或回复');
    expect(request().slice(-3)).toEqual(['再去灯塔','【世界书 · 灯塔】\n暗号是白帆。','【角色 · 守塔人】\n守塔人替 Traveler 保管钥匙。']);
    expect(loaded()).toEqual(['tower','keeper','tower','keeper']);
    expect(history().find(e => e.type === 'compaction')?.extData.summary).toMatchObject({coveredThroughEntryId:old.accepted.assistantEntryId});
  });

  it('keeps the bundled sprite hook on the current user and its standard always-loaded roster', async () => {
    materials();
    await services.plugins.initialize();
    services.plugins.enable('sillyrealms/action-suggestions',false);
    const preset = services.presets.getDefault();
    services.presets.update('preset',{config:preset.config});
    services.worlds.update('world',{resources:[{type:'sprite',items:['keeper','traveler'].map(id=>({
      id:id+':idle',asset:'sr-asset://assets/portrait.png',prompt:'Idle',
    }))}]});
    const run = submit('去灯塔');
    expect((await run.finished).event).toBe('run.completed');
    const messages = request();
    expect(messages.find(text=>text.startsWith('去灯塔'))).toContain('sr_ext_character_sprite');
    expect(messages.find(text=>text.includes('- name: Traveler'))).not.toContain('守塔人');
    expect(messages).toContain('【角色 · 守塔人】\n守塔人替 Traveler 保管钥匙。');
  });

  it('saves material only alongside visible output, including partial output', async () => {
    materials();
    script([failure('provider_error')]);
    await submit('灯塔').finished;
    expect(loaded()).toEqual([]);
    script([failure('provider_error','半句')]);
    await submit('灯塔').finished;
    expect(loaded()).toEqual(['tower','keeper']);
  });
});
