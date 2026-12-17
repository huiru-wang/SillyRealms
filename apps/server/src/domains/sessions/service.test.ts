import {addUsage,emptyUsage} from '../agent/index.js';
import { replayAssistant } from '../../shared/transcript.js';
import { seedMessage } from '../../testing/run-fixtures.js';
import { worldPublication } from '../../testing/fixtures.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../../infrastructure/database/connection.js';
import { createServices, type Services } from '../../app/services.js';
import { narrativeAgent } from '../../testing/fixtures.js';
import { type SessionService, type UpdateSessionInput } from './service.js';

let db: DatabaseSync, services: Services, sessions: SessionService, dataRoot: string;
beforeEach(() => {
  db = openDatabase(':memory:');
  dataRoot = mkdtempSync(join(tmpdir(), 'sr-session-service-'));
  services = createServices(db, dataRoot);
  services.models.create({ id: 'model', name: 'Model', providerId: 'provider', modelId: 'actual-model', credentialRef: 'credential-ref' });
  services.agents.register({ ...narrativeAgent(), id: 'preset' });
  services.worlds.create({ id: 'world', specVersion: '0.8', publication: worldPublication(), name: 'World', characters: [{ id: 'traveler', name: 'Traveler', user_selectable: true }], openings: [{ id: 'start', name: 'Start', content: 'Begin' }] });
  sessions = services.sessions;
});
afterEach(() => { vi.restoreAllMocks(); db.close(); rmSync(dataRoot, { recursive: true, force: true }); });

function create(id = 'session') {
  return sessions.create({ id, worldId: 'world', runtimeConfig: { agentId: 'preset', apiModelConfigId: 'model' }, userCharacterId: 'traveler' });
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
    expect(() => sessions.create({ worldId: 'world', runtimeConfig: { agentId: 'preset', apiModelConfigId: 'model' }, userCharacterId: 'npc' })).toThrow('INVALID_SESSION_CHARACTER');
    expect(sessions.list()).toEqual([]);
    const created = create();
    expect(() => sessions.update(created.id, { userCharacterId: 'npc' } as never)).toThrow();
    expect(sessions.require(created.id).userCharacterId).toBe('traveler');
  });

  it('rejects missing world/model/preset references atomically', () => {
    const input = { id: 'bad', worldId: 'world', runtimeConfig: { agentId: 'preset', apiModelConfigId: 'model' }, userCharacterId: 'traveler' };
    expect(() => sessions.create({ ...input, worldId: 'missing' })).toThrow('WORLD_NOT_FOUND');
    expect(() => sessions.create({ ...input, runtimeConfig: { ...input.runtimeConfig, apiModelConfigId: 'missing' } })).toThrow('MODEL_CONFIG_NOT_FOUND');
    expect(() => sessions.create({ ...input, runtimeConfig: { ...input.runtimeConfig, agentId: 'missing' } })).toThrow('INVALID_REQUEST');
    expect(sessions.list()).toHaveLength(0);
    create();
    expect(() => sessions.update('session', { title: 'must rollback', runtimeConfig: { agentId: 'missing' } })).toThrow('INVALID_REQUEST');
    expect(sessions.get('session')!.title).toBeNull();
  });

  it('counts requested worlds in one service operation, including zero counts', () => {
    services.worlds.create({ id: 'other', specVersion: '0.8', publication: worldPublication(), name: 'Other', characters: [{ id: 'traveler', name: 'Traveler', user_selectable: true }], openings: [{ id: 'start', name: 'Start', content: 'Begin' }] });
    create('one'); create('two');
    sessions.create({ id: 'three', worldId: 'other', runtimeConfig: { agentId: 'preset', apiModelConfigId: 'model' }, userCharacterId: 'traveler' });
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
    expect(services.threads.getEntry({sessionId:'a',threadId:'main'}, 'entry')).toBeNull();
    expect(sessions.delete('a')).toBe(false);
  });
});


describe('run metrics, integrity and settlement', () => {
  const body = (id:string, role:'assistant'|'user', parentId:string|null) => ({
    id, parentId, timestamp:1, payload:{message:role==='assistant'?replayAssistant(id,1):{role,content:id,timestamp:1}},
  });
  function begin(runId: string) {
    const permit = services.cache.acquireRun({threadId:'main',sessionId:'session',worldId:'world',runId});
    const assistantId = runId+'-a', user = body(runId+'-u','user',sessions.require('session').tipEntryId);
    services.threads.beginRun(permit, sessions.require('session').runtimeConfig.agentId, user);
    return {permit,assistantId,user};
  }
  const main = {usage:emptyUsage()};
  it('never initializes or exposes run state', () => {
    create();
    sessions.createOpening('session','opening',body('intro','assistant',null));
    const {permit}=begin('next');
    services.threads.settleRun(permit,null,main);
    services.cache.releaseRun(permit);
    for (const item of services.threads.listRuns({sessionId:'session',threadId:'main'}).items) {
      expect(item).not.toHaveProperty('hasRunState');
      expect(services.threads.getRun({sessionId:'session',threadId:'main'},item.id)).not.toHaveProperty('state');
    }
    expect(db.prepare('SELECT * FROM run_data').all()).toEqual([]);
  });
  it('reads displayable thinking from native messages and omits empty, redacted and signature fields', () => {
    create();
    sessions.createOpening('session', 'opening', body('intro', 'assistant', null));
    const content = [{type:'text', text:'intro'}, {type:'thinking', thinking:'', thinkingSignature:'opaque'},
      {type:'thinking', thinking:'hidden', redacted:true}];
    function saveNative() {
      db.prepare("UPDATE entries SET payload=? WHERE id='intro'").run(JSON.stringify({message:{...replayAssistant('intro',1),content}}));
    }
    saveNative();
    const before = services.threads.getRun({sessionId:'session',threadId:'main'},'opening').messages[0]!;
    expect(before).not.toHaveProperty('reasoning_content');
    content.push({type:'thinking',thinking:'公开',thinkingSignature:'opaque'});
    saveNative();
    expect(services.threads.listRuns({sessionId:'session',threadId:'main'}).items[0]!.messages[0]).toEqual({...before,reasoning_content:'公开'});
  });
  it('checks both permit and execution identity, rolls back invalid messages and metrics, and releases without orphaning entries', () => {
    create();
    const {permit,user,assistantId} = begin('r');
    const answer = {id:assistantId, parentId:user.id, message:replayAssistant(assistantId,1), status:'streaming' as const};
    expect(() => services.threads.saveAssistant({...permit},answer)).toThrow('SESSION_WRITE_LOCKED');
    expect(() => services.threads.saveAssistant(permit,{...answer,parentId:null})).toThrow('TIP_CONFLICT');
    expect(() => services.threads.settleRun(permit,null,{usage:{...emptyUsage(),totalTokens:-1}})).toThrow();
    expect(services.threads.getHistory({sessionId:'session',threadId:'main'}).map(e=>e.id)).toEqual([user.id]);
    expect(services.threads.getRun({sessionId:'session',threadId:'main'},'r')).toMatchObject({status:'running',usage:emptyUsage()});
    const injected = {...answer,extData:{output:{forged:true}}};
    services.threads.saveAssistant(permit,{...injected,status:'complete'});
    services.threads.settleRun(permit,null,main);
    services.cache.releaseRun(permit);
    expect(services.threads.getEntry({sessionId:'session',threadId:'main'},assistantId)).toMatchObject({extData:{},status:'complete',seq:2});
    const next = begin('r2');
    services.threads.settleRun(next.permit,'cancelled',main);
    expect(() => services.threads.settleRun(next.permit,'cancelled',main)).toThrow('RUN_NOT_FOUND');
    services.cache.releaseRun(next.permit);
  });

  it('checks result ownership, order and idempotency, then closes just the missing tail once on restart', () => {
    create();
    const { permit, assistantId } = begin('r');
    const calls = ['a','b'].map(id => ({type:'toolCall' as const,id,name:'read_materials',arguments:{ids:[id]}}));
    expect(() => services.threads.saveAssistant(permit,{id:assistantId,status:'complete',message:{
      ...replayAssistant('',1), content:[calls[0]!,calls[0]!], stopReason:'toolUse',
    }})).toThrow('INVALID_NARRATIVE_HISTORY');
    services.threads.saveAssistant(permit,{id:assistantId,status:'complete',message:{
      ...replayAssistant('',1), content:calls, stopReason:'toolUse',
    }});
    const result = {role:'toolResult' as const, toolName:'read_materials', toolCallId:'a', isError:false,
      content:[{type:'text' as const,text:'secret'}],details:[{kind:'character',id:'a'}],timestamp:2};
    const meta = {assistantEntryId:assistantId,order:0,source:'pi' as const,status:'success' as const,
      display:{label:'读取世界资料',summary:'已读取 1 条'}};
    expect(() => services.threads.appendToolResult({...permit},result,meta)).toThrow('SESSION_WRITE_LOCKED');
    expect(() => services.threads.appendToolResult(permit,{...result,toolName:'forged'},meta)).toThrow();
    expect(() => services.threads.appendToolResult(permit,{...result,toolCallId:'b'},{...meta,order:1})).toThrow('TIP_CONFLICT');
    expect(() => services.threads.appendToolResult(permit,{...result,details:[{kind:'character',id:'a',text:'secret'}]},meta)).toThrow();
    expect(sessions.require('session').tipEntryId).toBe(assistantId);
    const first = services.threads.appendToolResult(permit,result,meta);
    expect(services.threads.appendToolResult(permit,result,meta)).toEqual({id:first.id,inserted:false});
    expect(() => services.threads.appendToolResult(permit,{...result,timestamp:3},meta)).toThrow('MESSAGE_PERSIST_FAILED');
    expect(sessions.require('session').tipEntryId).toBe(first.id);
    services.cache.releaseRun(permit);
    services.threads.recoverInterruptedRuns();
    const after = services.threads.getHistory({sessionId:'session',threadId:'main'});
    expect(after).toHaveLength(4);
    expect(after[3]).toMatchObject({parentId:first.id,role:'toolResult',payload:{message:{toolCallId:'b',details:[],isError:true}},
      extData:{tool:{source:'interruption',status:'interrupted'}}});
    expect(services.threads.getRun({sessionId:'session',threadId:'main'},'r').tools.map(t=>t.status)).toEqual(['success','interrupted']);
    services.threads.recoverInterruptedRuns();
    expect(services.threads.getHistory({sessionId:'session',threadId:'main'})).toEqual(after);
    expect(sessions.require('session').tipEntryId).toBe(after[3]?.id);
  });

  it('settles all attempts once, rolls back both aggregates and keeps known totals on recovery',()=>{
    create();
    const usage=(n:number)=>({...emptyUsage(),inputTokens:n,totalTokens:n});
    const first=begin('one');
    services.threads.settleRun(first.permit,null,{usage:usage(100)});
    services.cache.releaseRun(first.permit);
    const second=begin('two');
    const sum=[30,10,20,5].map(usage).reduce(addUsage);
    services.threads.progress(second.permit,sum);
    expect(()=>services.threads.settleRun(second.permit,null,{usage:sum},()=>{throw Error('rollback');})).toThrow('rollback');
    expect(services.threads.getRun({sessionId:'session',threadId:'main'},'two').status).toBe('running');
    expect(services.threads.recordedUsage({sessionId:'session',threadId:'main'})).toEqual(usage(100));
    services.threads.settleRun(second.permit,null,{usage:sum});
    expect(()=>services.threads.settleRun(second.permit,null,{usage:sum})).toThrow();
    services.cache.releaseRun(second.permit);
    expect(services.threads.recordedUsage({sessionId:'session',threadId:'main'})).toEqual(usage(165));
    const third=begin('three');
    services.threads.progress(third.permit,usage(12));
    services.cache.releaseRun(third.permit);
    expect(()=>services.sessions.delete('session')).toThrow('SESSION_WRITE_LOCKED');
    services.threads.recoverInterruptedRuns();
    services.threads.recoverInterruptedRuns();
    expect(services.threads.recordedUsage({sessionId:'session',threadId:'main'})).toEqual({...usage(177),complete:false});
  });
});
