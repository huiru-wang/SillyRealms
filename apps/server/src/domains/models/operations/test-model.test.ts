import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '../../../platform/errors.js';
import { openDatabase } from '../../../infrastructure/database/connection.js';
import type { AssistantMessage, Models } from '@earendil-works/pi-ai';
import type { ChatModel } from '../catalog.js';
import { CredentialService } from '../../credentials/index.js';
import { ModelService } from '../service.js';
import { memoryCredentials } from '../../../testing/credentials.js';
import { createTestModel } from './test-model.js';

let db: DatabaseSync;
beforeEach(() => { db = openDatabase(':memory:'); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); db.close(); });

const model: ChatModel = {
  provider: 'test', id: 'test-model', name: 'Test model', api: 'openai-completions',
  input: ['text'], reasoning: false, contextWindow: 8192, maxTokens: 8, baseUrl: 'https://example.invalid',
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
};
const usage = { inputTokens: 5, outputTokens: 1, totalTokens: 6, cacheReadTokens: 0, cacheWriteTokens: 0 };
const done: AssistantMessage = {
  role: 'assistant', api: model.api, provider: model.provider, model: model.id, timestamp: 0,
  content: [{ type: 'text', text: 'OK' }], stopReason: 'stop',
  usage: { input: 5, output: 1, totalTokens: 6, cacheRead: 0, cacheWrite: 0, cost: { ...model.cost, total: 0 } },
};

async function setup(message: AssistantMessage = done) {
  const store = memoryCredentials(), models = new ModelService(db);
  const credentials = new CredentialService('/test/v2-model-test', store);
  const config = models.create({
    id: 'saved-model', name: 'Saved configuration', providerId: model.provider, modelId: model.id,
    credentialRef: credentials.referenceFor('saved-model'),
  });
  await credentials.set(config.credentialRef, 'test-only-secret');
  const catalog = { requireChat: vi.fn(() => model) };
  const registry = { completeSimple: vi.fn<Models['completeSimple']>().mockResolvedValue(message) };
  return { config, store, models, credentials, catalog, registry,
    testModel: createTestModel({ models, credentials, catalog, registry }) };
}

function noNarrativeRecords() {
  expect(db.prepare('SELECT count(*) AS count FROM sessions').get()?.count).toBe(0);
  expect(db.prepare('SELECT count(*) AS count FROM entries').get()?.count).toBe(0);
}

describe('saved model connection test', () => {
  it('makes one bounded request from saved configuration and returns only safe fields', async () => {
    const { config, registry, catalog, testModel } = await setup();
    const result = await testModel(config.id);
    expect(result).toEqual({ providerId: 'test', modelId: 'test-model', connected: true, durationMs: expect.any(Number), usage });
    expect(catalog.requireChat).toHaveBeenCalledWith(config.providerId, config.modelId);
    expect(registry.completeSimple).toHaveBeenCalledOnce();
    const [selected, messages, options] = registry.completeSimple.mock.calls[0]!;
    expect(selected).toBe(model);
    expect(messages.messages).toEqual([{ role: 'user', content: 'Reply with OK.', timestamp: expect.any(Number) }]);
    expect(options).toMatchObject({ apiKey: 'test-only-secret', maxTokens: 8, maxRetries: 0 });
    expect(options?.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.stringify(result)).not.toMatch(/test-only-secret|credentialRef|Reply with OK|\"text\"/);
    noNarrativeRecords();
  });

  it('accepts a final response without deltas and preserves unknown usage as null', async () => {
    const { config, testModel } = await setup({ ...done, usage: { ...done.usage, input: 0, totalTokens: 1 } });
    expect(await testModel(config.id)).toMatchObject({ connected: true, usage: null });
  });

  it('rejects missing saved configuration, unknown model and absent credentials before sending', async () => {
    const { config, registry, catalog, credentials, testModel } = await setup();
    await expect(testModel('absent')).rejects.toMatchObject({ code: 'MODEL_CONFIG_NOT_FOUND' });
    catalog.requireChat.mockImplementationOnce(() => { throw new AppError('MODEL_NOT_FOUND'); });
    await expect(testModel(config.id)).rejects.toMatchObject({ code: 'MODEL_NOT_FOUND' });
    await credentials.delete(config.credentialRef);
    await expect(testModel(config.id)).rejects.toMatchObject({ code: 'CREDENTIAL_NOT_CONFIGURED' });
    expect(registry.completeSimple).not.toHaveBeenCalled();
    noNarrativeRecords();
  });

  it.each([
    [{ stopReason: 'length' }, 'MODEL_OUTPUT_INCOMPLETE'],
    [{ stopReason: 'deferred' }, 'MODEL_OUTPUT_INCOMPLETE'],
    [{ content: [{ type: 'text', text: ' ' }] }, 'MODEL_OUTPUT_INVALID'],
    [{ stopReason: 'toolUse' }, 'MODEL_OUTPUT_INVALID'],
    [{ stopReason: 'error', errorMessage: 'context_length_exceeded' }, 'PROVIDER_CONTEXT_WINDOW_EXCEEDED'],
  ] satisfies [Partial<AssistantMessage>, string][])('rejects unsuccessful completions', async (fields, code) => {
    const { config, registry, testModel } = await setup({ ...done, ...fields });
    await expect(testModel(config.id)).rejects.toMatchObject({ code, message: code });
    expect(registry.completeSimple).toHaveBeenCalledOnce();
    noNarrativeRecords();
  });

  it('does not expose raw provider exceptions or error detail', async () => {
    const { config, registry, testModel } = await setup();
    registry.completeSimple.mockImplementationOnce(() => { throw new Error('private provider response: test-only-secret'); });
    await expect(testModel(config.id)).rejects.toMatchObject({ code: 'PROVIDER_ERROR', message: 'PROVIDER_ERROR' });
    registry.completeSimple.mockImplementationOnce(() => { throw new AppError('PROVIDER_ERROR', 'test-only-secret'); });
    await expect(testModel(config.id)).rejects.toMatchObject({ code: 'PROVIDER_ERROR', message: 'PROVIDER_ERROR' });
  });

  it('cancels credential waiting without sending a request or using a late credential', async () => {
    const { config, store, registry, testModel } = await setup();
    let release!: (secret: string) => void;
    store.get = () => new Promise<string>(resolve => { release = resolve; });
    const controller = new AbortController();
    const pending = testModel(config.id, controller.signal);
    const rejected = expect(pending).rejects.toMatchObject({ code: 'RUN_STOPPED' });
    controller.abort();
    await rejected;
    release('late-test-only-secret');
    await Promise.resolve();
    expect(registry.completeSimple).not.toHaveBeenCalled();
    noNarrativeRecords();
  });

  it('cancels a provider that ignores AbortSignal without waiting for generator cleanup', async () => {
    const { config, registry, testModel } = await setup();
    let entered!: () => void;
    const streaming = new Promise<void>(resolve => { entered = resolve; });
    let release!: () => void;
    const delayed = new Promise<void>(resolve => { release = resolve; });
    registry.completeSimple.mockImplementation(async () => { entered(); await delayed; return done; });
    const controller = new AbortController();
    const pending = testModel(config.id, controller.signal);
    const rejected = expect(pending).rejects.toMatchObject({ code: 'RUN_STOPPED' });
    await streaming;
    controller.abort();
    await rejected;
    release();
    noNarrativeRecords();
  });

  it('bounds an unresponsive credential lookup and cleans up the timeout', async () => {
    const { config, store, registry, testModel } = await setup();
    vi.useFakeTimers();
    store.get = () => new Promise(() => {});
    const pending = testModel(config.id);
    const rejected = expect(pending).rejects.toMatchObject({ code: 'PROVIDER_ERROR' });
    await vi.advanceTimersByTimeAsync(30_000);
    await rejected;
    expect(registry.completeSimple).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('rejects a pre-aborted test and clears timers after success', async () => {
    const { config, catalog, testModel } = await setup();
    vi.useFakeTimers();
    await expect(testModel(config.id, AbortSignal.abort())).rejects.toMatchObject({ code: 'RUN_STOPPED' });
    expect(catalog.requireChat).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    await expect(testModel(config.id)).resolves.toMatchObject({ connected: true });
    expect(vi.getTimerCount()).toBe(0);
  });
});
