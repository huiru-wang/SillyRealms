import { worldPublication } from '../../../testing/fixtures.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { EventHub, type SessionEvent } from '../../../infrastructure/events/event-hub.js';
import { openDatabase } from '../../../infrastructure/database/connection.js';
import { bindTransaction } from '../../../infrastructure/database/transaction.js';
import { createServices, type Services } from '../../../app/services.js';
import { createStateUsecase, type StateUsecase } from './update.js';

let db: DatabaseSync, services: Services, stateUsecase: StateUsecase, dataRoot: string, events: EventHub;
beforeEach(() => {
  db = openDatabase(':memory:');
  events = new EventHub();
  dataRoot = mkdtempSync(join(tmpdir(), 'sr-state-usecase-'));
  services = createServices(db, dataRoot);
  services.models.create({ id: 'model', name: 'Model', providerId: 'provider', modelId: 'model', credentialRef: 'credential-ref' });
  services.worlds.create({
    id: 'world', specVersion: '0.8', publication: worldPublication(), name: 'World', characters: [{ id: 'traveler', name: 'Traveler', user_selectable: true }], openings: [{ id: 'start', name: 'Start', content: 'Begin' }],
    stateDefinition: {  }, state: { day: 1, weather: 'rain' },
  });
  for (const id of ['one', 'two']) services.sessions.create({
    id, worldId: 'world', runtimeConfig: { agentId: 'narrative', apiModelConfigId: 'model' }, userCharacterId: 'traveler',
    state: { reputation: 0, coins: 1 },
  });
  stateUsecase = createStateUsecase({ worlds: services.worlds, sessions: services.sessions, state: services.state, cache: services.cache, transaction: bindTransaction(db), events });
});
afterEach(() => { vi.restoreAllMocks(); db.close(); rmSync(dataRoot, { recursive: true, force: true }); });

it('queries multiple fields of the specified session with one snapshot read', () => {
  services.sessions.setState('one', {coins: 8});
  const read = vi.spyOn(services.sessions, 'getState');
  expect(stateUsecase.query({ scope: 'session', sessionId: 'one' }, ['coins', 'other', 'coins'])).toEqual([
    { path: 'coins', value: 8 }, { path: 'other' }, { path: 'coins', value: 8 },
  ]);
  expect(read).toHaveBeenCalledTimes(1);
  expect(read).toHaveBeenCalledWith('one');
});

describe('independent state field writes', () => {
  beforeEach(() => {
    const number = (root: string, value: number) => ({
      type: 'number', value, min: 0, max: 10, description: root, rules: { [root]: 'Update this value.' },
    });
    const profile = {
      type: 'json', value: { name: 'Alice', score: 0 }, description: 'Profile',
      rules: { profile: 'Profile state.', 'profile.name': 'Current name.', 'profile.score': 'Current score.' },
    };
    services.worlds.update('world', {
      stateDefinition: {
        global: [
          { id: "day", ...number('day', 1) },
          { id: "weather", type: 'string', value: 'rain', description: 'Weather', rules: { weather: 'Current weather.' } },
        ],
        session: [
          { id: "coins", ...number('coins', 1) },
          { id: "reputation", ...number('reputation', 0) },
          { id: "profile", ...profile },
        ],
      },
    });
  });

  it('rolls back only the failed field, keeps earlier commits and continues in input order', () => {
    const notifications: SessionEvent[] = [];
    events.subscribe('one', event => notifications.push(event));
    const persist = services.sessions.setState.bind(services.sessions);
    vi.spyOn(services.sessions, 'setState').mockImplementation((id, value) => {
      const result = persist(id, value);
      if (value.coins === 3) throw new Error('private SQL storage detail');
      return result;
    });
    const result = stateUsecase.update({ scope: 'session', sessionId: 'one' }, [
      { path: 'coins', value: 2 },
      { path: 'coins', value: 3 },
      { path: 'reputation', value: 5 },
      { path: 'coins', value: 99 },
      { path: 'missing', value: 1 },
    ]);
    expect(result.map(item => item.success)).toEqual([true, false, true, false, true]);
    expect(result[1]).toEqual({
      path: 'coins', scope: 'session', success: false, errorCode: 'INTERNAL_ERROR', errorMessage: '服务内部错误',
    });
    expect(result[3]).toMatchObject({
      path: 'coins', scope: 'session', success: false, errorCode: 'STATE_OUT_OF_RANGE',
      stateScope: 'session', statePath: 'coins',
    });
    expect(services.state.requireSession('one')).toEqual({ coins: 2, reputation: 5 });
    expect(services.state.requireSession('two')).toEqual({ coins: 1, reputation: 0 });
    expect(notifications).toEqual([
      { event: 'state.changed', data: { path: 'coins', scope: 'session', value: 2 } },
      { event: 'state.changed', data: { path: 'reputation', scope: 'session', value: 5 } },
    ]);
  });

  it('does not reject an existing field because other scope roots are missing or invalid', () => {
    services.sessions.setState('one', { coins: 1, reputation: 'invalid old value', extra: true });
    expect(stateUsecase.update({ scope: 'session', sessionId: 'one' }, [{ path: 'coins', value: 4 }])).toEqual([
      { path: 'coins', scope: 'session', success: true, errorCode: null, errorMessage: '' },
    ]);
    expect(services.state.requireSession('one')).toEqual({ coins: 4, reputation: 'invalid old value', extra: true });
  });

  it('ignores missing paths in every scope without rewriting a snapshot', () => {
    services.sessions.setState('one', { coins: 1, profile: { name: 'Alice', score: 0 } });
    const globalWrite = vi.spyOn(services.worlds, 'setState');
    const sessionWrite = vi.spyOn(services.sessions, 'setState');
    const updates = [
      { path: 'missing', value: 1 },
      { path: 'profile.missing', value: 2 },
      { path: 'profile.missing.child', value: 3 },
    ];
    for (const results of [
      stateUsecase.update({ scope: 'global', worldId: 'world' }, updates),
      stateUsecase.update({ scope: 'session', sessionId: 'one' }, updates),
    ]) {
      expect(results).toHaveLength(3);
      expect(results.every(result => result.success && result.errorCode === null && result.errorMessage === '')).toBe(true);
    }
    expect(globalWrite).not.toHaveBeenCalled();
    expect(sessionWrite).not.toHaveBeenCalled();
  });

  it('discards the change and event if the transaction cannot commit', () => {
    const run = bindTransaction(db);
    const usecase = createStateUsecase({
      ...services, events, transaction: work => run(() => { work(); throw new Error('commit failed'); }),
    });
    const notify = vi.spyOn(events, 'publish');
    expect(usecase.update({ scope: 'global', worldId: 'world' }, [{ path: 'day', value: 4 }])[0])
      .toMatchObject({ success: false, errorCode: 'INTERNAL_ERROR' });
    expect(services.state.requireGlobal('world').day).toBe(1);
    expect(notify).not.toHaveBeenCalled();
  });

  it('publishes after each commit, isolates failing listeners and preserves field order', () => {
    const order: string[] = [], observedCoins: unknown[] = [];
    const transaction = bindTransaction(db);
    stateUsecase = createStateUsecase({
      worlds: services.worlds, sessions: services.sessions, state: services.state, cache: services.cache, events,
      transaction: work => { const result = transaction(work); order.push('commit'); return result; },
    });
    const other = vi.fn();
    events.subscribe('two', other);
    events.subscribe('one', () => { throw new Error('disconnected subscriber'); });
    for (const connection of ['first', 'second']) events.subscribe('one', event => {
      order.push(connection + ':' + String(event.data.value));
      observedCoins.push(services.state.requireSession('one').coins);
    });
    expect(stateUsecase.update({ scope: 'session', sessionId: 'one' }, [{ path: 'coins', value: 2 }, { path: 'coins', value: 3 }]).every(result => result.success)).toBe(true);
    expect(order).toEqual(['commit', 'first:2', 'second:2', 'commit', 'first:3', 'second:3']);
    expect(observedCoins).toEqual([2, 2, 3, 3]);
    expect(other).not.toHaveBeenCalled();
  });

  it('rejects run targets without notifying or redirecting to session state', () => {
    const listener = vi.fn();
    events.subscribe('one', listener);
    const invalid = { scope: 'run', sessionId: 'one' } as unknown as Parameters<StateUsecase['query']>[0];
    expect(() => stateUsecase.query(invalid)).toThrow('INVALID_REQUEST');
    expect(() => stateUsecase.update(invalid, [{path:'coins',value:8}])).toThrow('INVALID_REQUEST');
    expect(services.state.requireSession('one').coins).toBe(1);
    expect(listener).not.toHaveBeenCalled();
  });

  it('does not publish ignored, equal or rejected fields in any scope', () => {
    const listener = vi.fn();
    events.subscribe('one', listener);
    expect(stateUsecase.update({ scope: 'global', worldId: 'world' }, [{ path: 'day', value: 1 }, { path: 'missing', value: 2 }]).every(result => result.success)).toBe(true);
    const patch = (updates: Parameters<StateUsecase['update']>[1]) =>
      stateUsecase.update({ scope: 'session', sessionId: 'one' }, updates);
    expect(patch([{ path: 'coins', value: 1 }, { path: 'missing', value: 2 }, { path: 'coins', value: 99 }, { path: '', value: 1 }])
      .map(result => result.success)).toEqual([true, true, false, false]);
    expect(listener).not.toHaveBeenCalled();
  });

  it('persists complete replacement objects including fields without rule text', () => {
    services.sessions.setState('one', { coins: 1, profile: { name: 'Alice', score: 0 } });
    const result = stateUsecase.update({ scope: 'session', sessionId: 'one' }, [
      { path: 'profile', value: { name: 'Bob', score: 1, unknown: true } },
      { path: 'coins', value: 2 },
    ]);
    expect(result.map(item => item.success)).toEqual([true, true]);
    expect(services.state.requireSession('one')).toEqual({ coins: 2, profile: { name: 'Bob', score: 1, unknown: true } });
  });

  it('rejects absent owners even for an empty update list', () => {
    expect(() => stateUsecase.update({ scope: 'global', worldId: 'missing' }, [])).toThrow('WORLD_NOT_FOUND');
    expect(() => stateUsecase.update({ scope: 'session', sessionId: 'missing' }, [])).toThrow('SESSION_NOT_FOUND');
    expect(stateUsecase.update({ scope: 'global', worldId: 'world' }, [])).toEqual([]);
    expect(stateUsecase.update({ scope: 'session', sessionId: 'one' }, [])).toEqual([]);
  });
});

describe('effective state events', () => {
  it('broadcasts global changes to every session of this world without list pagination', () => {
    const received: { id: string; event: SessionEvent }[] = [];
    const ids = ['one', 'two'];
    for (let index = 0; index < 101; index++) {
      const id = 'extra-' + index;
      ids.push(id);
      services.sessions.create({ id, worldId: 'world', runtimeConfig: { agentId: 'narrative', apiModelConfigId: 'model' }, userCharacterId: 'traveler' });
    }
    services.worlds.create({ id: 'other', specVersion: '0.8', publication: worldPublication(), name: 'Other', characters: [{ id: 'traveler', name: 'Traveler', user_selectable: true }], openings: [{ id: 'start', name: 'Start', content: 'Begin' }] });
    services.sessions.create({ id: 'foreign', worldId: 'other', runtimeConfig: { agentId: 'narrative', apiModelConfigId: 'model' }, userCharacterId: 'traveler' });
    const foreign = vi.fn();
    events.subscribe('foreign', foreign);
    for (const id of ids) events.subscribe(id, event => received.push({ id, event }));
    services.worlds.update('world', { stateDefinition: { global: [{ id: "day", type: 'number', value: 1, description: 'Day' }] } });
    stateUsecase.update({ scope: 'global', worldId: 'world' }, [{ path: 'day', value: 2 }]);
    expect(received.map(item => item.id).sort()).toEqual(ids.sort());
    for (const { event } of received) expect(event).toEqual({ event: 'state.changed', data: { scope: 'global', path: 'day', value: 2 } });
    expect(foreign).not.toHaveBeenCalled();
  });
});
