import { seedMessage } from '../../testing/run-fixtures.js';
import { worldPublication } from '../../testing/fixtures.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../../infrastructure/database/connection.js';
import { createServices, type Services } from '../../app/services.js';
import { narrativePreset } from '../../testing/fixtures.js';
import { type SessionService, type UpdateSessionInput } from './service.js';

let db: DatabaseSync, services: Services, sessions: SessionService, dataRoot: string;
beforeEach(() => {
  db = openDatabase(':memory:');
  dataRoot = mkdtempSync(join(tmpdir(), 'sr-session-service-'));
  services = createServices(db, dataRoot);
  services.models.create({ id: 'model', name: 'Model', providerId: 'provider', modelId: 'actual-model', credentialRef: 'credential-ref' });
  services.presets.create({ ...narrativePreset(), id: 'preset' });
  services.worlds.create({ id: 'world', specVersion: '0.8', publication: worldPublication(), name: 'World', characters: [{ id: 'traveler', name: 'Traveler', user_selectable: true }], openings: [{ id: 'start', name: 'Start', content: 'Begin' }] });
  sessions = services.sessions;
});
afterEach(() => { vi.restoreAllMocks(); db.close(); rmSync(dataRoot, { recursive: true, force: true }); });

function create(id = 'session') {
  return sessions.create({ id, worldId: 'world', runtimeConfig: { narrativePresetId: 'preset', apiModelConfigId: 'model' }, userCharacterId: 'traveler' });
}
describe('session records and references', () => {
  it('starts with no tip and changes only the session-owned fields', () => {
    vi.spyOn(Date, 'now').mockReturnValue(100);
    const created = create();
    expect(created).toMatchObject({ tipEntryId: null, state: {}, createdAt: 100, updatedAt: 100 });
    expect(Object.keys(created).sort()).toEqual([
      'createdAt', 'id', 'runtimeConfig', 'state', 'tipEntryId', 'title', 'updatedAt', 'userCharacterId', 'worldId',
    ]);
    sessions.setState(created.id, { coins: 7 });
    vi.mocked(Date.now).mockReturnValue(200);
    expect(sessions.update(created.id, { title: 'Renamed' })).toMatchObject({
      title: 'Renamed', state: { coins: 7 }, createdAt: 100, updatedAt: 200,
    });
    expect(() => sessions.update(created.id, { state: {} } as unknown as UpdateSessionInput)).toThrow();
    expect(sessions.get('missing')).toBeNull();
  });

  it('validates the selected character and keeps identity fixed after creation', () => {
    expect(() => sessions.create({ worldId: 'world', runtimeConfig: { narrativePresetId: 'preset', apiModelConfigId: 'model' }, userCharacterId: 'npc' })).toThrow('INVALID_SESSION_CHARACTER');
    expect(sessions.list()).toEqual([]);
    const created = create();
    expect(() => sessions.update(created.id, { userCharacterId: 'npc' } as never)).toThrow();
    expect(sessions.require(created.id).userCharacterId).toBe('traveler');
  });

  it('rejects missing world/model/preset references atomically', () => {
    const input = { id: 'bad', worldId: 'world', runtimeConfig: { narrativePresetId: 'preset', apiModelConfigId: 'model' }, userCharacterId: 'traveler' };
    expect(() => sessions.create({ ...input, worldId: 'missing' })).toThrow('WORLD_NOT_FOUND');
    expect(() => sessions.create({ ...input, runtimeConfig: { ...input.runtimeConfig, apiModelConfigId: 'missing' } })).toThrow('MODEL_CONFIG_NOT_FOUND');
    expect(() => sessions.create({ ...input, runtimeConfig: { ...input.runtimeConfig, narrativePresetId: 'missing' } })).toThrow('PRESET_NOT_FOUND');
    expect(sessions.list()).toHaveLength(0);
    create();
    expect(() => sessions.update('session', { title: 'must rollback', runtimeConfig: { narrativePresetId: 'missing' } })).toThrow('PRESET_NOT_FOUND');
    expect(sessions.get('session')!.title).toBeNull();
  });

  it('counts requested worlds in one service operation, including zero counts', () => {
    services.worlds.create({ id: 'other', specVersion: '0.8', publication: worldPublication(), name: 'Other', characters: [{ id: 'traveler', name: 'Traveler', user_selectable: true }], openings: [{ id: 'start', name: 'Start', content: 'Begin' }] });
    create('one'); create('two');
    sessions.create({ id: 'three', worldId: 'other', runtimeConfig: { narrativePresetId: 'preset', apiModelConfigId: 'model' }, userCharacterId: 'traveler' });
    expect(sessions.countByWorldIds(['world', 'other', 'missing', 'world'])).toEqual({ world: 2, other: 1, missing: 0 });
    expect(sessions.countByWorldIds(['other'])).toEqual({ other: 1 });
    expect(sessions.countByWorldIds([])).toEqual({});
    sessions.delete('one');
    expect(sessions.countByWorldIds(['world'])).toEqual({ world: 1 });
    expect(() => sessions.countByWorldIds([' world'])).toThrow();
  });

  it('lists by a stable updated-at/id cursor and cascades entries on deletion', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(100);
    create('a'); create('b'); create('c');
    const first = sessions.list({ worldId: 'world', limit: 2 });
    expect(first.map(value => value.id)).toEqual(['c', 'b']);
    expect(sessions.listPage({ worldId: 'world', limit: 2 })).toEqual({ items: first, hasMore: true });
    expect(sessions.listPage({ before: { updatedAt: 100, id: 'b' }, limit: 2 }).hasMore).toBe(false);
    expect(sessions.list({ before: { updatedAt: 100, id: 'b' } }).map(value => value.id)).toEqual(['a']);
    seedMessage(services, 'a', { id:'entry', runId:'opening', type:'message', role:'assistant', payload:{message:{role:'assistant',content:'Hello',timestamp:1}} }, db);
    await expect(services.worlds.delete('world')).rejects.toThrow();
    expect(sessions.delete('a')).toBe(true);
    expect(sessions.getEntry('a', 'entry')).toBeNull();
    expect(sessions.delete('a')).toBe(false);
  });
});


describe('run metrics, integrity and settlement', () => {
  const body = (id:string, role:'assistant'|'user', parentId:string|null) => ({
    id, parentId, timestamp:1, payload:{message:{role,content:id,timestamp:1}},
  });
  function begin(runId: string) {
    const permit = services.cache.acquireRun({sessionId:'session',worldId:'world',runId});
    const assistantId = runId+'-a', user = body(runId+'-u','user',sessions.require('session').tipEntryId);
    sessions.beginRun('session',runId,user,permit);
    return {permit,assistantId,user};
  }
  const main = {
    requests:[{requestId:'q',modelId:'actual-model',provider:'provider',usage:null}],
    context:{requestId:'q',apiModelConfigId:'model',contextWindowTokens:8192,contextComposition:{systemBytes:12,historyBytes:23,summaryBytes:0}},
  };
  it('projects only state presence from each saved run in list and detail reads', () => {
    create();
    sessions.createOpening('session', 'opening', body('intro', 'assistant', null), [{id:'coins', value:null}]);
    const { permit } = begin('next');
    sessions.settleRun(permit, null, null);
    services.cache.releaseRun(permit);
    sessions.setRunState('session', 'next', []);
    const summary = () => sessions.listRuns('session').items.map(({id, hasRunState}) => [id, hasRunState]);
    expect(summary()).toEqual([['next', false], ['opening', true]]);
    expect(sessions.getRun('session', 'opening')).toMatchObject({hasRunState:true});
    expect(sessions.getRun('session', 'opening')).not.toHaveProperty('state');
    db.prepare("UPDATE runs SET state=NULL WHERE id='opening'").run();
    expect(sessions.getRun('session', 'opening').hasRunState).toBe(false);
  });
  it('reads displayable thinking from older native messages and omits empty, redacted and signature fields', () => {
    create();
    sessions.createOpening('session', 'opening', body('intro', 'assistant', null), []);
    const content = [{type:'text', text:'intro'}, {type:'thinking', thinking:'', thinkingSignature:'opaque'},
      {type:'thinking', thinking:'hidden', redacted:true}];
    function saveNative() {
      db.prepare("UPDATE entries SET ext_data=? WHERE id='intro'").run(JSON.stringify({modelMessage:{role:'assistant', content}}));
    }
    saveNative();
    const before = sessions.getRun('session','opening').messages[0]!;
    expect(before).not.toHaveProperty('reasoning_content');
    content.push({type:'thinking',thinking:'公开',thinkingSignature:'opaque'});
    saveNative();
    expect(sessions.listRuns('session').items[0]!.messages[0]).toEqual({...before,reasoning_content:'公开'});
  });
  it('checks both permit and execution identity, rolls back invalid messages and metrics, and releases without orphaning entries', () => {
    create();
    const {permit,user,assistantId} = begin('r');
    const answer = body(assistantId,'assistant',user.id);
    expect(() => sessions.appendAssistant({...permit},answer,'streaming')).toThrow('SESSION_WRITE_LOCKED');
    expect(() => sessions.appendAssistant(permit,{...answer,parentId:null},'streaming')).toThrow('TIP_CONFLICT');
    expect(() => sessions.settleRun(permit,null,{...main,context:{...main.context,requestId:'unowned'}})).toThrow('INVALID_REQUEST_METRICS');
    expect(sessions.getHistory('session').map(e=>e.id)).toEqual([user.id]);
    expect(sessions.getRun('session','r')).toMatchObject({status:'running',usage:{recordedRequestCount:0}});
    const injected = {...answer,extData:{output:{forged:true}}};
    sessions.appendAssistant(permit,injected,'complete');
    sessions.settleRun(permit,null,main);
    services.cache.releaseRun(permit);
    expect(sessions.getEntry('session',assistantId)).toMatchObject({extData:{},status:'complete',seq:2});
    const next = begin('r2');
    expect(() => sessions.settleRun(next.permit,'cancelled',main)).toThrow('DUPLICATE_REQUEST_METRICS');
    sessions.settleRun(next.permit,'cancelled',null);
    services.cache.releaseRun(next.permit);
  });

  it('preserves summary metrics alongside the main request and marks stale contexts', () => {
    create();
    const {permit,user,assistantId} = begin('r');
    sessions.appendSummary('session',{id:'c',parentId:user.id,runId:'r',text:'summary',coveredThroughEntryId:user.id,
      sourceHash:'0'.repeat(64),metrics:{requests:[{...main.requests[0]!,requestId:'summary-call'}]}},permit);
    sessions.appendAssistant(permit,body(assistantId,'assistant','c'),'complete');
    sessions.settleRun(permit,null,main);
    services.cache.releaseRun(permit);
    expect(sessions.recordedUsage('session')).toMatchObject({recordedRequestCount:2,unknownUsageRequestCount:2,
      latestContext:{stale:false,modelId:'actual-model',inputTokens:null,cacheReadTokens:null,contextWindowTokens:8192,maxContextTokens:null}});
    services.models.update('model',{modelId:'renamed'});
    expect(sessions.recordedUsage('session').latestContext?.stale).toBe(true);
    expect(sessions.getEntry('session','c')).toMatchObject({status:null});
    expect(sessions.getRun('session','r').messages.map(m=>m.id)).toEqual([user.id,assistantId]);
  });

  it('keeps measured totals when the latest request is cancelled without usage', () => {
    create();
    const measured = {inputTokens:100, outputTokens:10, totalTokens:110, cacheReadTokens:40, cacheWriteTokens:0};
    const first = begin('first');
    sessions.settleRun(first.permit, null, {...main, requests:[{...main.requests[0]!, usage:measured}]});
    services.cache.releaseRun(first.permit);
    expect(sessions.recordedUsage('session').latestContext).toMatchObject({inputTokens:100, cacheReadTokens:40});

    const next = begin('next');
    sessions.settleRun(next.permit, 'cancelled', {requests:[{...main.requests[0]!, requestId:'cancelled-call'}]});
    services.cache.releaseRun(next.permit);
    expect(sessions.recordedUsage('session')).toMatchObject({
      recordedRequestCount:2, unknownUsageRequestCount:1, knownUsage:measured,
      latestContext:{inputTokens:null, cacheReadTokens:null},
    });
  });
});
