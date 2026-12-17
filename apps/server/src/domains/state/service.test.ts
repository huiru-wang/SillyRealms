import { worldPublication } from '../../testing/fixtures.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../../infrastructure/database/connection.js';
import { createServices, type Services } from '../../app/services.js';
import type { SessionService } from '../sessions/index.js';
import type { StateService, StateUpdate } from './service.js';

let db: DatabaseSync, services: Services, sessions: SessionService, state: StateService, dataRoot: string;
beforeEach(() => {
  db = openDatabase(':memory:');
  dataRoot = mkdtempSync(join(tmpdir(), 'sr-state-service-'));
  services = createServices(db, dataRoot);
  services.models.create({ id: 'model', name: 'Model', providerId: 'provider', modelId: 'model', credentialRef: 'credential-ref' });
  services.worlds.create({
    id: 'world', specVersion: '0.8', publication: worldPublication(), name: 'World', characters: [{ id: 'traveler', name: 'Traveler', user_selectable: true }], openings: [{ id: 'start', name: 'Start', content: 'Begin' }],
    stateDefinition: {  }, state: { day: 1 },
  });
  sessions = services.sessions;
  state = services.state;
  for (const id of ['one', 'two']) sessions.create({
    id, worldId: 'world', runtimeConfig: { agentId: 'narrative', apiModelConfigId: 'model' }, userCharacterId: 'traveler', state: { reputation: 0 },
  });
});
afterEach(() => { vi.restoreAllMocks(); db.close(); rmSync(dataRoot, { recursive: true, force: true }); });

describe('read-only scope snapshots', () => {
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

  it('captures isolated global and session views without reading any Run', () => {
    const input = { worldId: 'world', sessionId: 'one' };
    const prepare = vi.spyOn(db, 'prepare');
    const views = state.getViews(input);
    expect(views).toEqual({ global: { day: 1 }, session: { reputation: 0 } });
    views.session.reputation = 12;
    expect(state.getViews(input).session.reputation).toBe(0);
    expect(prepare.mock.calls.map(([sql]) => sql).join(' ')).not.toMatch(/\b(?:runs|entries|run_data)\b/iu);
  });

  it('rejects obsolete Run definitions even when empty', () => {
    expect(() => state.prepareSessionState({ run: [] })).toThrow();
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
    } });
    services.worlds.setState('world', { count: 1, profile: profile.value });
    sessions.setState('one', { count: 1, profile: profile.value });
  });

  function prepareObject(scope: 'global' | 'session', update: StateUpdate) {
    const world = services.worlds.require('world');
    return state.prepareObjectPatch(scope, scope === 'global' ? world.state : state.requireSession('one'), world.stateDefinition, update);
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
    expect(prepareObject('session', { path: 'profile', value: { coins: 9, unruled: true } }).changed).toBe(true);
    expect(prepareObject('global', { path: 'profile.items', value: [{ name: 'key', extra: true }] }).changed).toBe(true);
    expect(state.getGlobal('world')).toEqual({ count: 1, profile: profile.value });
  });

  it('rejects unsafe or unsupported paths even when the root is absent', () => {
    for (const path of ['', 'missing..value', '__proto__.value', 'profile.constructor', 'profile.items[]', 'profile.items[-1]', 'profile.items[1.0]', 'profile.items[01]',
      'profile.items[0]name', 'profile.items.[0]', 'profile.items[0].constructor', 'profile[0]', 'profile.items.0.name']) {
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

  it('preserves unrelated fields during a nested session update', () => {
    sessions.setState('one', { count: 'invalid number', profile: profile.value });
    expect(prepareObject('session', { path: 'profile.coins', value: 8 })).toEqual({
      changed: true, snapshot: { count: 'invalid number', profile: { ...profile.value, coins: 8 } },
    });
    expect(state.requireSession('one').profile).toEqual(profile.value);
  });
});

describe('nested state paths', () => {
  it('updates an existing restaurant dish without changing siblings or the session snapshot', () => {
    const id = '饭馆营业', path = '饭馆营业.客单[0].菜饭[1].待上';
    const value = { 客单: [{ 菜饭: [{ 待上: 2 }, { 待上: 1 }] }] };
    const definition = {session: [{id, type:'json', value, description:'饭馆'}]};
    const result = state.prepareObjectPatch('session', {[id]: value}, definition, {path, value:0});
    const updated = { 客单: [{ 菜饭: [{ 待上: 2 }, { 待上: 0 }] }] };
    expect(result.snapshot).toEqual({[id]: updated});
    expect(state.selectPaths(result.snapshot, [path])).toEqual([{path, value:0}]);
    expect(state.describeChange('session', {[id]:value}, {[id]:updated}, path)?.data)
      .toEqual({scope:'session', path, value:0});
    expect(value.客单[0]!.菜饭[1]!.待上).toBe(1);
  });

  it('addresses a root array and consecutive indices without extending it', () => {
    const value = [[null, 3]], snapshot = {grid:value};
    const schema = {global:[{id:'grid', type:'json', description:'Grid', value}]};
    const patch = (path:string) => state.prepareObjectPatch('global', snapshot, schema, {path, value:0});
    expect(patch('grid[0][0]').snapshot).toEqual({grid:[[0,3]]});
    expect(patch('grid[0][2]').changed).toBe(false);
    expect(state.selectPaths(snapshot, ['grid[0][0]', 'grid[1]'])).toEqual([{path:'grid[0][0]',value:null},{path:'grid[1]'}]);
  });
});
