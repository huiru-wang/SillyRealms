import { seedMessage } from '../../testing/run-fixtures.js';
import { worldPublication } from '../../testing/fixtures.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase, type JsonValue } from '../../infrastructure/database/connection.js';
import { createServices, type Services } from '../../services.js';
import type { SessionService } from '../sessions/service.js';
import { narrativePreset } from '../../testing/fixtures.js';
import type { StateService, StateUpdate } from './service.js';

let db: DatabaseSync, services: Services, sessions: SessionService, state: StateService, dataRoot: string;
beforeEach(() => {
  db = openDatabase(':memory:');
  dataRoot = mkdtempSync(join(tmpdir(), 'sr-state-service-'));
  services = createServices(db, dataRoot);
  services.models.create({ id: 'model', name: 'Model', providerId: 'provider', modelId: 'model', credentialRef: 'credential-ref' });
  services.presets.create({ ...narrativePreset(), id: 'preset' });
  services.worlds.create({
    id: 'world', specVersion: '0.5', publication: worldPublication(), name: 'World', characters: [{ id: 'traveler', name: 'Traveler', user_selectable: true }], openings: [{ id: 'start', name: 'Start', content: 'Begin' }],
    stateDefinition: {  }, state: { day: 1 },
  });
  sessions = services.sessions;
  state = services.state;
  for (const id of ['one', 'two']) sessions.create({
    id, worldId: 'world', runtimeConfig: { narrativePresetId: 'preset', apiModelConfigId: 'model' }, userCharacterId: 'traveler', state: { reputation: 0 },
  });
});
afterEach(() => { vi.restoreAllMocks(); db.close(); rmSync(dataRoot, { recursive: true, force: true }); });

function append(id: string, parentId?: string, sessionId = 'one') {
  return seedMessage(services, sessionId, {
    id, parentId, runId: id + '-run', type: 'message', role: 'assistant',
    payload: { message: { role: 'assistant', content: id, timestamp: 1 } },
  });
}

describe('read-only scope snapshots and inheritance', () => {
  it('keeps global runtime state separate from definitions and session state', () => {
    services.worlds.setState('world', { day: 2 });
    sessions.setState('one', { reputation: 10 });
    expect(state.getGlobal('world')).toEqual({ day: 2 });
    expect(state.getSession('one')).toEqual({ reputation: 10 });
    expect(state.getSession('two')).toEqual({ reputation: 0 });
    expect(services.worlds.get('world')!.stateDefinition).toEqual({  });
    expect(state.getGlobal('missing')).toBeNull();
    expect(state.getSession('missing')).toBeNull();
    expect(() => state.requireGlobal('missing')).toThrow('WORLD_NOT_FOUND');
    expect(() => state.requireSession('missing')).toThrow('SESSION_NOT_FOUND');
  });

  it('copies the last run snapshot independently of intervening compaction', () => {
    append('root');
    sessions.setRunState('one', 'root-run', [{ id: 'coins', value: 3 }]);
    seedMessage(services, 'one', { id: 'summary', runId: 'compact', type: 'compaction', role: null, payload: { summary: 'Summary' } });
    append('answer');
    expect(sessions.getRunState('one', 'answer-run')).toEqual([{ id: 'coins', value: 3 }]);
    sessions.setRunState('one', 'answer-run', [{ id: 'coins', value: 99 }]);
    append('continuation');
    expect(sessions.getRunState('one', 'root-run')).toEqual([{ id: 'coins', value: 3 }]);
    expect(sessions.getRunState('one', 'continuation-run')).toEqual([{ id: 'coins', value: 99 }]);
    expect(sessions.getRunState('one', 'continuation-run')).toEqual([{ id: 'coins', value: 99 }]);
    expect(sessions.getRunState('one', 'answer-run')).toEqual([{ id: 'coins', value: 99 }]);
  });

  it('treats SQL NULL and [] as empty and copies only the immediate predecessor', () => {
    append('root');
    sessions.setRunState('one', 'root-run', [{ id: 'nullable', value: null }]);
    append('child');
    expect(state.requireRun('one', 'child-run')).toEqual([{ id: 'nullable', value: null }]);
    db.prepare('UPDATE runs SET state=NULL WHERE id=?').run('child-run');
    append('next');
    expect(state.requireRun('one', 'child-run')).toEqual([]);
    expect(state.requireRun('one', 'next-run')).toEqual([]);
    expect(db.prepare('SELECT state FROM runs WHERE id=?').get('next-run')?.state).toBe('[]');
    expect(() => state.requireRun('two', 'root-run')).toThrow('RUN_NOT_FOUND');
    expect(sessions.getRunState('one', 'missing')).toBeUndefined();
    expect(state.requireRun('one', 'root-run')).toEqual([{ id: 'nullable', value: null }]);
  });

  it('builds read-only views at an explicit predecessor and never initializes missing run state', () => {
    expect(state.getViews({ worldId: 'world', sessionId: 'one' })).toEqual({
      global: { day: 1 }, session: { reputation: 0 }, run: {},
    });
    append('root');
    sessions.setRunState('one', 'root-run', [{ id: 'coins', value: 3 }]);
    append('child');
    const views = state.getViews({ worldId: 'world', sessionId: 'one', runId: 'child-run' });
    expect(views.run).toEqual({ coins: 3 });
    expect(state.evaluateWhen('state.run["coins"].value === 3 && state.global["day"].value === 1', views)).toBe(true);
    views.run.coins = 99;
    expect(state.getViews({ worldId: 'world', sessionId: 'one', runId: 'child-run' }).run).toEqual({ coins: 3 });
    expect(sessions.getRunState('one', 'child-run')).toEqual(sessions.getRunState('one', 'root-run'));
    sessions.setRunState('one', 'child-run', []);
    expect(state.getViews({ worldId: 'world', sessionId: 'one', runId: 'child-run' }).run).toEqual({});
  });

  it('rejects malformed or duplicate message-state roots instead of interpreting them', () => {
    append('root');
    for (const invalid of [[{ id: 'coins', value: 1 }, { id: 'coins', value: 2 }], [1], [{ key: 'coins', value: 3 }]]) {
      expect(() => sessions.setRunState('one', 'root-run', invalid as JsonValue[])).toThrow();
      expect(sessions.getRunState('one', 'root-run')).toEqual([]);
    }
  });
});

describe('read-only field preparation with state v2 definitions', () => {
  const count = { type: 'number', value: 1, description: 'Count', rules: { count: 'Keep the count' }, min: 0, max: 10 };
  const profile = {
    type: 'json', value: { coins: 1, nested: { value: 2 }, items: [{ name: 'key' }] }, description: 'Profile',
    rules: {
      profile: 'Keep the profile', 'profile.coins': 'Coins', 'profile.nested': 'Nested',
      'profile.nested.value': 'Value', 'profile.items': 'Items', 'profile.items[]': 'Item',
      'profile.items[].name': 'Name', 'profile.optional': 'Optional', 'profile.optional.child': 'Child',
    },
  };
  const definitions = { count, profile, absent: { type: 'boolean', value: false, description: 'Absent', rules: { absent: 'Optional runtime root' } } };

  beforeEach(() => {
    services.worlds.update('world', { stateDefinition: {
      global: Object.entries(definitions).map(([id, field]) => ({ id, ...field })),
      session: Object.entries(definitions).map(([id, field]) => ({ id, ...field })),
      run: Object.entries(definitions).map(([id, field]) => ({ id, ...field })),
    } });
    services.worlds.setState('world', { count: 1, profile: profile.value });
    sessions.setState('one', { count: 1, profile: profile.value });
    append('root');
    sessions.setRunState('one', 'root-run', [{ id: 'count', value: 1 }, { id: 'profile', value: profile.value }]);
    append('child');
  });

  function prepareObject(scope: 'global' | 'session', update: StateUpdate) {
    const world = services.worlds.require('world');
    return state.prepareObjectPatch(scope, scope === 'global' ? world.state : state.requireSession('one'), world.stateDefinition, update);
  }

  function prepareRunPatch(update: StateUpdate) {
    return state.prepareRunPatch(state.requireRun('one', 'child-run'), services.worlds.require('world').stateDefinition, update);
  }

  it('selects native root values and distinguishes missing paths from explicit null', () => {
    const inventory = { keys: 0, items: ['map'], reward: null, visible: false, title: '' };
    expect(state.selectPaths({ inventory })).toEqual([{ path: 'inventory', value: inventory }]);
    expect(state.selectPaths({ inventory }, ['inventory.reward', 'missing', 'inventory.keys', 'inventory.keys', 'inventory.items', 'inventory.visible', 'inventory.title'])).toEqual([
      { path: 'inventory.reward', value: null }, { path: 'missing' },
      { path: 'inventory.keys', value: 0 }, { path: 'inventory.keys', value: 0 },
      { path: 'inventory.items', value: ['map'] }, { path: 'inventory.visible', value: false }, { path: 'inventory.title', value: '' },
    ]);
    expect(state.selectPaths({ inventory }, [])).toEqual([]);
    expect(() => state.selectPaths({ inventory }, ['inventory.items.0'])).toThrow('INVALID_REQUEST');
  });

  it('prepares independent object and root replacements without persisting', () => {
    const prepared = prepareObject('global', { path: 'profile.nested.value', value: 7 });
    expect(prepared).toEqual({ changed: true, snapshot: { count: 1, profile: { ...profile.value, nested: { value: 7 } } } });
    expect(state.getGlobal('world')).toEqual({ count: 1, profile: profile.value });
    const input = { coins: 9 };
    const session = prepareObject('session', { path: 'profile', value: input });
    input.coins = 99;
    expect(session).toEqual({ changed: true, snapshot: { count: 1, profile: { coins: 9 } } });
    expect(state.getSession('one')).toEqual({ count: 1, profile: profile.value });
  });

  it('ignores missing roots, intermediate nodes and leaves without creating them', () => {
    for (const path of ['missing', 'absent', 'profile.missing', 'profile.optional', 'profile.optional.child', 'profile.coins.child']) {
      expect(prepareObject('global', { path, value: 8 })).toEqual({
        changed: false, snapshot: { count: 1, profile: profile.value },
      });
    }
    expect(state.getGlobal('world')).toEqual({ count: 1, profile: profile.value });
  });

  it('ignores paths without a declared root even when a snapshot contains a value', () => {
    services.worlds.setState('world', { unregistered: 3 });
    expect(prepareObject('global', { path: 'unregistered', value: 4 })).toEqual({
      changed: false, snapshot: { unregistered: 3 },
    });
  });

  it('checks type and range without requiring rules for replacement fields or array elements', () => {
    expect(() => prepareObject('global', { path: 'count', value: 11 })).toThrow('STATE_OUT_OF_RANGE');
    expect(() => prepareObject('session', { path: 'count', value: 'invalid' })).toThrow('INVALID_STATE_VALUE');
    expect(prepareRunPatch({ path: 'profile', value: { coins: 9, unruled: true } }).changed).toBe(true);
    expect(prepareObject('global', { path: 'profile.items', value: [{ name: 'key', extra: true }] }).changed).toBe(true);
    expect(state.getGlobal('world')).toEqual({ count: 1, profile: profile.value });
    expect(sessions.getRunState('one', 'child-run')).toEqual(sessions.getRunState('one', 'root-run'));
  });

  it('rejects unsafe or unsupported paths even when the root is absent', () => {
    for (const path of ['', 'missing..value', '__proto__.value', 'profile.constructor', 'profile.items[0]', 'profile.items.0.name']) {
      expect(() => prepareObject('global', { path, value: 7 })).toThrow('INVALID_STATE_PATH');
    }
    expect(() => prepareObject('global', { path: 'profile', value: JSON.parse('{"__proto__":{"polluted":true}}') }))
      .toThrow('INVALID_STATE_KEY');
    expect(Object.hasOwn(Object.prototype, 'polluted')).toBe(false);
  });

  it('does not validate unrelated definitions, missing roots or existing values', () => {
    const world = services.worlds.require('world');
    vi.spyOn(services.worlds, 'require').mockReturnValue({
      ...world,
      stateDefinition: { global: [{ id: "count", ...count }, { id: "broken", type: 'invalid' }], session: 'invalid scope' },
      state: { count: 1, broken: { unruled: true } },
    });
    expect(prepareObject('global', { path: 'count', value: 2 })).toEqual({
      changed: true, snapshot: { count: 2, broken: { unruled: true } },
    });
  });

  it('copies inherited run state while leaving the owner and predecessor untouched', () => {
    const prepared = prepareRunPatch({ path: 'profile.coins', value: 8 });
    expect(prepared).toEqual({
      changed: true,
      snapshot: [{ id: 'count', value: 1 }, { id: 'profile', value: { ...profile.value, coins: 8 } }],
    });
    expect(sessions.getRunState('one', 'root-run')).toEqual([{ id: 'count', value: 1 }, { id: 'profile', value: profile.value }]);
    expect(sessions.getRunState('one', 'child-run')).toEqual(sessions.getRunState('one', 'root-run'));
  });

  it('retains the run snapshot for ignored or unchanged writes', () => {
    for (const [path, value] of [['missing', 8], ['profile.optional.child', 8], ['profile.coins', 1]] as const) {
      expect(prepareRunPatch({ path, value })).toEqual({ changed: false, snapshot: state.requireRun('one', 'child-run') });
    }
    sessions.setRunState('one', 'child-run', []);
    expect(prepareRunPatch({ path: 'count', value: 3 })).toEqual({ changed: false, snapshot: [] });
    expect(sessions.getRunState('one', 'child-run')).toEqual([]);
  });

  it('preserves unrelated run values without validating their definitions', () => {
    sessions.setRunState('one', 'child-run', [{ id: 'count', value: 'invalid number' }, { id: 'profile', value: profile.value }]);
    expect(prepareRunPatch({ path: 'profile.coins', value: 8 })).toEqual({
      changed: true,
      snapshot: [{ id: 'count', value: 'invalid number' }, { id: 'profile', value: { ...profile.value, coins: 8 } }],
    });
  });

  describe('model run update candidates', () => {
    const prepare = (updates: readonly unknown[], allowedRoots: readonly string[] = ['count', 'profile']) =>
      state.prepareRunUpdates({ sessionId: 'one', runId: 'child-run', allowedRoots, updates });

    it('keeps valid rows before and after failures, preserving inherited roots and metadata without writes', () => {
      const inherited: JsonValue[] = [
        { id: 'count', value: 1 },
        { id: 'profile', value: profile.value },
        { id: 'untouched', value: { private: true } },
      ];
      sessions.setRunState('one', 'child-run', inherited);
      const prepared = prepare([
        { path: 'count', value: 3, reason: 'Received coins' },
        { path: 'count', value: 99 },
        { path: 'profile', value: { coins: 7, unruled: true } },
        { path: 'profile.coins', value: 7 },
        { path: 'untouched', value: {} },
        { path: 'count', value: 5 },
      ]);
      expect(prepared.results.map(result => result.status)).toEqual([
        'success', 'invalid_value', 'success', 'success', 'invalid_path', 'success',
      ]);
      expect(prepared.results[1]).toMatchObject({ path: 'count', errorCode: 'STATE_OUT_OF_RANGE' });
      expect(prepared.results[4]).toMatchObject({ path: 'untouched', errorCode: 'STATE_ROOT_NOT_WRITABLE' });
      expect(prepared.updates).toEqual([
        { path: 'count', value: 3, reason: 'Received coins' },
        { path: 'profile', value: { coins: 7, unruled: true } },
        { path: 'profile.coins', value: 7 },
        { path: 'count', value: 5 },
      ]);
      expect(prepared).toMatchObject({ changed: true, snapshot: [
        { id: 'count', value: 5 },
        { id: 'profile', value: { coins: 7, unruled: true } },
        { id: 'untouched', value: { private: true } },
      ] });
      expect(prepared.change).toEqual({ event: 'state.changed', data: { scope: 'run', path: '', value: {
        count: 5, profile: { coins: 7, unruled: true }, untouched: { private: true },
      } } });
      expect(sessions.getRunState('one', 'child-run')).toEqual(inherited);
      expect(sessions.require('one').tipEntryId).toBe('child');
    });

    it('reports final equality after ordered replacements and keeps equal rows successful', () => {
      const prepared = prepare([{ path: 'count', value: 2 }, { path: 'count', value: 1 }, { path: 'count', value: 1 }]);
      expect(prepared.changed).toBe(false);
      expect(prepared.snapshot).toEqual(state.requireRun('one', 'child-run'));
      expect(prepared.results).toEqual([
        { path: 'count', status: 'success' }, { path: 'count', status: 'success' }, { path: 'count', status: 'success' },
      ]);
      expect(prepared.updates).toHaveLength(3);
    });

    it('rejects missing paths and undeclared roots while public field updates continue ignoring them', () => {
      sessions.setRunState('one', 'child-run', [
        { id: 'count', value: 1 }, { id: 'profile', value: profile.value }, { id: 'unregistered', value: 3 },
      ]);
      const paths = ['absent', 'profile.optional.child', 'profile.coins.child', 'unregistered'];
      const prepared = prepare(paths.map(path => ({ path, value: 8 })), ['absent', 'profile', 'unregistered']);
      expect(prepared.changed).toBe(false);
      expect(prepared.updates).toEqual([]);
      expect(prepared.results).toEqual(paths.map(path => ({
        path, status: 'invalid_path', errorCode: 'STATE_NOT_FOUND', statePath: path,
      })));
      expect(prepareRunPatch({ path: 'profile.optional.child', value: 8 }))
        .toEqual({ snapshot: state.requireRun('one', 'child-run'), changed: false });
    });

    it('isolates malformed updates, unsupported paths and forbidden value keys', () => {
      const prepared = prepare([
        [], null, { path: 'count' }, { path: 'count', value: 2, scope: 'global' },
        { path: 'count', value: 2, reason: {} },
        { path: 3, value: 2 }, { path: 'profile.items.0.name', value: 'another' },
        { path: '__proto__.polluted', value: true },
        { path: 'profile', value: JSON.parse('{"__proto__":{"polluted":true}}') },
        { path: 'count', value: 4 },
      ]);
      expect(prepared.results.map(result => result.status)).toEqual([
        'invalid_update', 'invalid_update', 'invalid_update', 'invalid_update', 'invalid_update',
        'invalid_path', 'invalid_path', 'invalid_path', 'invalid_value', 'success',
      ]);
      expect(prepared.updates).toEqual([{ path: 'count', value: 4 }]);
      expect(Object.hasOwn(Object.prototype, 'polluted')).toBe(false);
    });

    it('rejects arrays by index while allowing complete array replacement and permitted null values', () => {
      const items = [{ name: 'soup' }];
      const prepared = prepare([
        { path: 'profile.items[0]', value: { name: 'bad' } },
        { path: 'profile.items', value: items },
        { path: 'profile.nested', value: null },
        { path: 'profile.nested.value', value: 7 },
      ]);
      items[0]!.name = 'changed after processing';
      expect(prepared.results.map(result => result.status)).toEqual(['invalid_path', 'success', 'success', 'invalid_path']);
      expect(prepared.snapshot).toEqual([
        { id: 'count', value: 1 }, { id: 'profile', value: { coins: 1, nested: null, items: [{ name: 'soup' }] } },
      ]);
      expect(prepared.updates).toEqual([
        { path: 'profile.items', value: [{ name: 'soup' }] }, { path: 'profile.nested', value: null },
      ]);
    });

    it('catches an individual processing exception without losing earlier or later rows', () => {
      const broken = { path: 'count', get value(): number { throw new Error('unexpected getter'); } };
      const prepared = prepare([{ path: 'count', value: 2 }, broken, { path: 'profile.coins', value: 5 }]);
      expect(prepared.results.map(result => result.status)).toEqual(['success', 'processing_error', 'success']);
      expect(prepared.results[1]).toMatchObject({ path: 'count', errorCode: 'STATE_UPDATE_PROCESSING_FAILED' });
      expect(prepared.snapshot).toEqual([
        { id: 'count', value: 2 }, { id: 'profile', value: { ...profile.value, coins: 5 } },
      ]);
      expect(prepared.updates).toHaveLength(2);
    });

    it('never creates state and keeps material lookup failures outside per-row validation', () => {
      expect(prepare([])).toEqual({
        snapshot: state.requireRun('one', 'child-run'), changed: false, change: null, updates: [], results: [],
      });
      expect(prepare([{ path: 'count', value: 2 }], []).results[0])
        .toMatchObject({ status: 'invalid_path', errorCode: 'STATE_ROOT_NOT_WRITABLE' });
      sessions.setRunState('one', 'child-run', []);
      expect(prepare([{ path: 'count', value: 2 }])).toMatchObject({
        snapshot: [], changed: false, updates: [], results: [{ status: 'invalid_path', errorCode: 'STATE_NOT_FOUND' }],
      });
      expect(() => state.prepareRunUpdates({
        sessionId: 'missing', runId: 'child-run', allowedRoots: ['count'], updates: [],
      })).toThrow('SESSION_NOT_FOUND');
      expect(() => state.prepareRunUpdates({
        sessionId: 'one', runId: 'missing', allowedRoots: ['count'], updates: [],
      })).toThrow('RUN_NOT_FOUND');
    });
  });

});
