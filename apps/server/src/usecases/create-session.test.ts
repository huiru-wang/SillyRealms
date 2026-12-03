import { seedMessage } from '../testing/run-fixtures.js';
import type { Presentation } from '@sillyrealms/sdk/presentation';
import { worldPublication } from '../testing/fixtures.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase, type JsonObject } from '../infrastructure/database/connection.js';
import { bindTransaction } from '../infrastructure/database/transaction.js';
import { EventHub, type SessionEvent } from '../infrastructure/events/event-hub.js';
import { createServices, type Services } from '../services.js';
import { createUsecases, type Usecases } from '../usecases.js';
import { narrativePreset, promptNode } from '../testing/fixtures.js';
import { prepareContext, type ContextDependencies } from './context/index.js';
import type { ModelInfo } from '../infrastructure/model/client.js';
import { createSessionUsecase, type CreateSessionInput } from './create-session.js';

let db: DatabaseSync, dataRoot: string, services: Services, usecases: Usecases, events: EventHub;
const input: CreateSessionInput = { id: 'session', worldId: 'world', openingId: 'start', userCharacterId: 'traveler', runtimeConfig: { narrativePresetId: 'preset', apiModelConfigId: 'model' } };
const model: ModelInfo = {
  providerId: 'provider', modelId: 'model', name: 'Model', contextWindow: 64000, maxTokens: 8192,
  api: 'test', input: ['text'], reasoning: false, thinkingLevels: ['off'], thinkingLevelMap: null,
  promptCache: null, supportsMidConversationSystemMessages: true,
};
const number = (key: string, value: number) => ({ type: 'number', value, min: 0, max: 100, description: key, rules: { [key]: 'Change with the story.' } });
beforeEach(() => {
  db = openDatabase(':memory:');
  dataRoot = mkdtempSync(join(tmpdir(), 'sr-create-session-'));
  services = createServices(db, dataRoot);
  events = new EventHub();
  usecases = createUsecases({ services, events, transaction: bindTransaction(db) });
  const preset = narrativePreset();
  promptNode(preset.config.nodes, 'worldState').prompt = '<%- JSON.stringify(state.run, null, 4) %>';
  services.presets.create({ ...preset, id: 'preset' });
  services.models.create({ id: 'model', name: 'Model', providerId: 'provider', modelId: 'model', credentialRef: 'not-read-on-create' });
  services.worlds.create({
    id: 'world', name: 'World', specVersion: '0.5', publication: worldPublication(),
    characters: [{ id: 'traveler', name: '掌柜', user_selectable: true }, { id: 'npc', name: 'NPC' }],
    openings: [{ id: 'start', name: '夜归', content: '{{user.name}}，欢迎回来。{{user.name}}！', state: [{ id: "coins", value: 20 }, { id: "bag", value: { gold: 5 } }] }],
    stateDefinition: {
      global: [{ id: "day", ...number('day', 1) }],
      session: [{ id: "visits", ...number('visits', 0) }],
      run: [
        { id: "coins", ...number('coins', 1) },
        { id: "energy", ...number('energy', 5) },
        { id: "bag", type: 'json', value: { gold: 1, items: [] }, description: 'Bag', rules: { bag: 'Bag', 'bag.gold': 'Gold', 'bag.items': 'Items', 'bag.items[]': 'Item' } },
      ],
    }, state: { day: 9 },
  });
});
afterEach(async () => { await usecases.narrative.shutdown(); vi.restoreAllMocks(); db.close(); rmSync(dataRoot, { recursive: true, force: true }); });

describe('create a ready session', () => {
  it.each([{}, {apiModelConfigId: null}])('creates a following session only when the preset has a model (%j)', override => {
    const request = { ...input, runtimeConfig: { narrativePresetId: 'preset', ...override } };
    expect(() => usecases.createSession(request)).toThrow('NARRATIVE_MODEL_NOT_CONFIGURED');
    expect(services.sessions.get('session')).toBeNull();
    services.presets.update('preset', { apiModelConfigId: 'model' });
    expect(usecases.createSession(request).item.runtimeConfig.apiModelConfigId).toBeNull();
  });

  it('saves final content and complete local state, leaves global untouched, and emits once after commit', () => {
    const received: SessionEvent[] = [], order: string[] = [];
    const transaction = bindTransaction(db);
    const create = createSessionUsecase({ ...services, events, transaction: work => { const result = transaction(work); order.push('commit'); return result; } });
    const globalBefore = services.worlds.require('world');
    events.subscribe('session', () => { throw new Error('bad subscriber'); });
    events.subscribe('session', event => { received.push(event); order.push('event'); });
    const foreign = vi.fn(); events.subscribe('other', foreign);
    const result = create(input);
    expect(result.item).toMatchObject({ id: 'session', title: '夜归', tipEntryId: result.opening.message.id, state: { visits: 0 } });
    expect(services.sessions.getEntry('session', result.opening.message.id)!).toMatchObject({ sessionId: 'session', seq: 1, parentId: null, type: 'message', role: 'assistant',
      payload: { message: { role: 'assistant', content: '掌柜，欢迎回来。掌柜！', timestamp: result.opening.message.timestamp } },
      status: 'complete', extData: {} });
    expect(services.sessions.getRunState('session', result.opening.runId)).toEqual([
      { id: 'coins', value: 20 }, { id: 'energy', value: 5 }, { id: 'bag', value: { gold: 5 } },
    ]);
    expect(services.worlds.require('world')).toEqual(globalBefore);
    expect(services.sessions.getRun('session', result.opening.runId).capabilities).toEqual({
      stateUpdate: { status: 'success', updates: [
        { status: 'success', path: 'coins', value: 20 },
        { status: 'success', path: 'energy', value: 5 },
        { status: 'success', path: 'bag', value: { gold: 5 } },
      ] },
      actionSuggestions: { status: 'no_suggestions', items: [] },
    });
    expect(order).toEqual(['commit', 'event']);
    expect(received).toEqual([{ event: 'session.created', data: { sessionId: 'session', tipEntryId: result.opening.message.id, timestamp: result.opening.message.timestamp, opening: result.opening } }]);
    expect(foreign).not.toHaveBeenCalled();
    expect(services.sessions.getEntry('session', result.opening.message.id)!.extData).not.toHaveProperty('origin');
    expect(services.sessions.getEntry('session', result.opening.message.id)!).not.toHaveProperty('kind');
    expect(usecases.narrative.list('session').items.find(item => item.id === result.opening.runId)!).toMatchObject({ status: 'completed', finishedAt: result.opening.message.timestamp, messages: [result.opening.message] });
    expect(usecases.narrative.usage('session').recordedRequestCount).toBe(0);
  });

  it.each(['markdown', 'component'] as const)('keeps %s opening presentation out of the initial assistant message', type => {
    const opening = services.worlds.requireOpening('world', 'start');
    const presentation: Presentation = type === 'markdown'
      ? { type: 'markdown' as const, text: 'PREVIEW_ONLY {{user.name}}' }
      : { type: 'component' as const, component: 'PreviewOnly' };
    services.worlds.update('world', {
      openings: [{ id: opening.id, name: opening.name, content: opening.content, presentation }],
      components: [{ id: 'PreviewOnly', component: 'export default function PreviewOnly(){throw Error("must not execute on create")}' }],
    });
    const components = vi.spyOn(services.worlds, 'getComponents');
    const result = usecases.createSession(input);
    expect(result.opening.message.content).toBe('掌柜，欢迎回来。掌柜！');
    expect(JSON.stringify(result.opening.message)).not.toContain('PREVIEW_ONLY');
    expect(JSON.stringify(result.opening.message)).not.toContain('PreviewOnly');
    expect(components).not.toHaveBeenCalled();
  });

  it('substitutes every exact user placeholder once, keeping replacement syntax literal', () => {
    services.worlds.update('world', { characters: [{ id: 'traveler', name: '$&{{user.name}}', user_selectable: true }] });
    const result = usecases.createSession(input);
    expect(result.opening.message).toMatchObject({ content: '$&{{user.name}}，欢迎回来。$&{{user.name}}！' });
    expect(services.worlds.requireOpening('world', 'start').content).toBe('{{user.name}}，欢迎回来。{{user.name}}！');
  });

  it('supports absent definitions and preserves an explicit null title', () => {
    services.worlds.update('world', { stateDefinition: null, openings: [{ id: 'start', name: 'Start', content: 'Hello' }] });
    const result = usecases.createSession({ ...input, title: null });
    expect(result.item.title).toBeNull();
    expect(result.item.state).toEqual({});
    expect(services.sessions.getRunState('session', result.opening.runId)).toEqual([]);
    expect(services.sessions.getRun('session', result.opening.runId).capabilities).toEqual({
      stateUpdate: { status: 'no_updates', updates: [] }, actionSuggestions: { status: 'no_suggestions', items: [] },
    });
  });

  it.each([
    { openingId: 'foreign' }, { userCharacterId: 'npc' }, { userCharacterId: 'missing' },
    { runtimeConfig: { ...input.runtimeConfig, narrativePresetId: 'missing' } }, { runtimeConfig: { ...input.runtimeConfig, apiModelConfigId: 'missing' } }, { worldId: 'missing' },
  ])('rejects invalid selections without a session or notification: %j', patch => {
    const publish = vi.spyOn(events, 'publish');
    expect(() => usecases.createSession({ ...input, ...patch })).toThrow();
    expect(services.sessions.get('session')).toBeNull();
    expect(publish).not.toHaveBeenCalled();
  });

  it('rejects a globally playable character excluded by the opening before any writes', () => {
    const opening = services.worlds.requireOpening('world', 'start');
    services.worlds.update('world', {
      characters: [{ id: 'traveler', name: '掌柜', user_selectable: true }, { id: 'other', name: '来客', user_selectable: true }],
      openings: [{ ...opening, user_character_ids: ['other'] }],
    });
    const publish = vi.spyOn(events, 'publish');
    expect(() => usecases.createSession(input)).toThrow('INVALID_SESSION_CHARACTER');
    expect(services.sessions.get('session')).toBeNull();
    for (const table of ['runs', 'entries']) expect(db.prepare('SELECT count(*) AS n FROM ' + table).get()?.n).toBe(0);
    expect(publish).not.toHaveBeenCalled();
    const result = usecases.createSession({ ...input, userCharacterId: 'other' });
    expect(result.opening.message.content).toBe('来客，欢迎回来。来客！');
    expect(result.item.userCharacterId).toBe('other');
  });

  it('rejects an absent opening and caller-supplied state at the usecase boundary', () => {
    const missing: Partial<CreateSessionInput> = { ...input };
    delete missing.openingId;
    expect(() => usecases.createSession(missing as CreateSessionInput)).toThrow();
    expect(() => usecases.createSession({ ...input, state: {} } as CreateSessionInput)).toThrow();
    expect(services.sessions.get('session')).toBeNull();
  });

  it('allows opening overrides without rules for the new fields', () => {
    services.worlds.update('world', { openings: [{ id: 'start', name: 'Start', content: 'Hi', state: [{ id: "bag", value: { surprise: true } }] }] });
    expect(services.sessions.getRunState('session', usecases.createSession(input).opening.runId)).toContainEqual({ id: 'bag', value: { surprise: true } });
  });

  it.each([{ unknown: 1 }, { coins: 999 }, { 'bag.gold': 1 }] as JsonObject[])('rejects invalid initial overrides: %j', initialState => {
    const opening = { id: 'start', name: 'Start', content: 'Hi', state: Object.entries(initialState).map(([id, value]) => ({ id, value })) };
    expect(() => services.worlds.update('world', { openings: [opening] })).toThrow('INVALID_WORLD_CARD');
    // A malformed storage/source projection must still fail before session persistence.
    vi.spyOn(services.worlds, 'requireOpening').mockReturnValue(opening);
    const publish = vi.spyOn(events, 'publish');
    expect(() => usecases.createSession(input)).toThrow();
    expect(services.sessions.get('session')).toBeNull();
    expect(publish).not.toHaveBeenCalled();
  });

  it('rolls back both the session and first entry if saving its outcome fails', () => {
    const publish = vi.spyOn(events, 'publish');
    const persist = services.sessions.createOpening.bind(services.sessions);
    vi.spyOn(services.sessions, 'createOpening').mockImplementationOnce((...args) => { persist(...args); throw new Error('save failed'); });
    expect(() => usecases.createSession(input)).toThrow('save failed');
    expect(services.sessions.get('session')).toBeNull();
    expect(db.prepare('SELECT count(*) AS count FROM entries').get()!.count).toBe(0);
    expect(publish).not.toHaveBeenCalled();
    expect(services.state.requireGlobal('world')).toEqual({ day: 9 });
  });

  it('does not duplicate a session, first entry or creation event for an existing id', () => {
    const publish = vi.spyOn(events, 'publish');
    const result = usecases.createSession(input);
    expect(() => usecases.createSession(input)).toThrow();
    expect(services.sessions.getHistory('session')).toEqual([services.sessions.getEntry('session', result.opening.message.id)!]);
    expect(publish).toHaveBeenCalledTimes(1);
  });

  it('keeps runs unclassified and paginates the initial message as an ordinary group', () => {
    const result = usecases.createSession(input);
    for (let index = 0; index < 5; index++) seedMessage(services, 'session', {
      runId: 'run-' + index, type: 'message', role: 'assistant', payload: { message: { role: 'assistant', content: 'Body', timestamp: 1 } },
    });
    const first = usecases.narrative.list('session');
    expect(first.items).toHaveLength(5);
    expect(first.items.every(item => item.status === 'completed' && !('kind' in item))).toBe(true);
    const last = usecases.narrative.list('session', { beforePageKey: first.nextPageKey! });
    expect(last.items).toHaveLength(1);
    expect(last.items[0]).toMatchObject({ id: result.opening.runId, status: 'completed' });
    expect(last.hasMore).toBe(false);
  });

  it('uses the saved first message and inherited state in the first user turn', async () => {
    const result = usecases.createSession(input);
    const user = seedMessage(services, 'session', { runId: 'next', type: 'message', role: 'user', payload: { message: { role: 'user', content: '进门', timestamp: 1 } } });
    const summarize = vi.fn<ContextDependencies['summarize']>(async () => ({ ok: false }));
    const context = await prepareContext({
      ...services, modelClient: { resolve: () => model, assertMessageOrder: vi.fn() }, summarize,
    }, {
      sessionId: 'session', signal: new AbortController().signal,
    });
    expect(context.ok).toBe(true);
    if (!context.ok) throw new Error(context.failure.code);
    expect(context.parentEntryId).toBe(user.id);
    expect(context.request.messages.filter(message => message.role === 'assistant'))
      .toEqual([{ role: 'assistant', timestamp: result.opening.message.timestamp, content: [
        '掌柜，欢迎回来。掌柜！', '', '<state_update>',
        '{"path":"coins","value":20}', '{"path":"energy","value":5}', '{"path":"bag","value":{"gold":5}}',
        '</state_update>', '<action_suggestions>[]</action_suggestions>',
      ].join('\n') }]);
    expect(context.request.allowedStateUpdateRoots).toEqual(['coins', 'energy', 'bag']);
    const instructions = context.request.messages.at(-1)!.content;
    const facts = context.request.messages.find(message => message.role === 'system' && message.content.includes('"value": 20'));
    expect(facts?.content).toContain('"gold": 5');
    expect(facts?.content).toContain('Change with the story.');
    expect(instructions).not.toContain('Change with the story.');
    expect(instructions).not.toContain('"value": 20');
    expect(services.state.getViews({ worldId: 'world', sessionId: 'session', runId: user.runId }))
      .toEqual({ global: { day: 9 }, session: { visits: 0 }, run: { coins: 20, energy: 5, bag: { gold: 5 } } });
    expect(services.state.requireRun('session', user.runId)).toEqual(services.sessions.getRunState('session', result.opening.runId));
    expect(summarize).not.toHaveBeenCalled();
  });
});
