import { seedMessage } from '../../testing/run-fixtures.js';
import { worldPublication } from '../../testing/fixtures.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase, type JsonValue } from '../../infrastructure/database/connection.js';
import { createServices, type Services } from '../../app/services.js';
import type { SessionService } from '../sessions/index.js';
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
});

describe('model JSONL state updates', () => {
  const definition: JsonValue = { run: [
    { id: '收支账', type: 'number', description: '累计实收', value: 12, min: 0 },
    { id: '账本', type: 'json', description: '账本', value: null },
  ] };
  const initial = [{ id: '收支账', value: 12 }, { id: '账本', value: null }];
  const apply = (...blocks: string[]) => state.prepareModelUpdates(initial, definition, ['收支账', '账本'], blocks);

  it('updates an existing restaurant dish in order and preserves siblings and the inherited snapshot', () => {
    const id = '饭馆营业', path = '饭馆营业.客单[0].菜饭[1].待上';
    const value = { 客单: [{ 菜饭: [{ 待上: 2 }, { 待上: 1 }] }] };
    const inherited = [{id, value}];
    const blocks = [
      {path, value: 0},
      {path: '饭馆营业.客单[1]', value: {}},
    ].map(row => JSON.stringify(row)).join('\n');
    const result = state.prepareModelUpdates(inherited, {run: [{id, type:'json', value, description:'饭馆'}]}, [id], [blocks]);
    expect(result.diagnostics).toEqual({status:'partial_success', accepted:1,
      issues:[{block:1, line:2, code:'STATE_NOT_FOUND'}]});
    const updated = { 客单: [{ 菜饭: [{ 待上: 2 }, { 待上: 0 }] }] };
    expect(result.nextState).toEqual([{id, value:updated}]);
    expect(state.selectPaths(result.nextState!, [path])).toEqual([{path, value:0}]);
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

  it('keeps valid lines, their order and their block and line diagnostics', () => {
    const first = '\r\n{"path":"收支账","value":20,"reason":"实收八文"}\r\n{"path":"收支账","value":-1}';
    expect(apply(first)).toMatchObject({ diagnostics: { status: 'partial_success', accepted: 1,
      issues: [{ block: 1, line: 3 }] }, change: { data: { value: { 收支账: 20, 账本: null } } } });
    const result = apply(first, [
      '{"path":"收支账","value":18}',
      '{"path":"账本","value":{"余额":18,"明细":[]}}',
      '{"path":"账本.明细","value":["支出"]}',
      '{"path":"账本.明细.0","value":"无效"}',
    ].join('\n'));
    expect(result.diagnostics).toMatchObject({ status: 'partial_success', accepted: 4,
      issues: [{ block: 1, line: 3 }, { block: 2, line: 4 }] });
    expect(result.nextState).toEqual([{ id: '收支账', value: 18 }, { id: '账本', value: { 余额: 18, 明细: ['支出'] } }]);
    expect(initial[1]?.value).toBeNull();
  });

  it('rejects each malformed, unauthorized or missing field independently', () => {
    const bad = [
      '[]', '{', String.raw`{"path":"账本","value":{"a":1,"\u0061":2}}`,
      '{"path":"收支账","value":1,"extra":2}', '{"path":"收支账","value":2,"reason":null}',
      '{"path":"收支账"}', '{"value":1}', '{"path":"other","value":2}',
      '{"path":"账本.missing","value":2}', '{"path":"收支账","value":1e999}',
    ];
    const result = apply(bad.join('\n'));
    expect(result.diagnostics.status).toBe('invalid_updates');
    expect(result.diagnostics.issues.map(issue => issue.line)).toEqual(bad.map((_, i) => i + 1));
    expect(result.nextState).toBeUndefined();
    expect(result.change).toBeNull();
    expect(apply(String.raw`{"path":"账本","value":"第一行\n\u003c第二行\u003e"}`).nextState?.[1])
      .toEqual({ id: '账本', value: '第一行\n<第二行>' });
  });

  it('counts same-value writes and suppresses net-zero changes', () => {
    for (const result of [apply(), apply('  \r\n')]) {
      expect(result.diagnostics).toEqual({ status: 'no_updates', accepted: 0, issues: [] });
      expect(result.nextState).toBeUndefined();
    }
    const result = apply(...[12, 20, 12].map(value => JSON.stringify({ path: '收支账', value })));
    expect(result).toEqual({ diagnostics: { status: 'success', accepted: 3, issues: [] }, nextState: undefined, change: null });
  });
});
