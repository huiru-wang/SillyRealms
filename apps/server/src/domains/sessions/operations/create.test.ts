import {createAgent,emptyUsage} from '../../agent/index.js';
import { replayAssistant } from '../../../shared/transcript.js';
import { seedMessage } from '../../../testing/run-fixtures.js';
import type { Presentation } from '@sillyrealms/sdk/presentation';
import { worldPublication } from '../../../testing/fixtures.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase, type JsonObject } from '../../../infrastructure/database/connection.js';
import { bindTransaction } from '../../../infrastructure/database/transaction.js';
import { EventHub, type SessionEvent } from '../../../infrastructure/events/event-hub.js';
import { createServices, type Services } from '../../../app/services.js';
import { createUsecases, type Usecases } from '../../../app/usecases.js';
import { createSessionUsecase, type CreateSessionInput } from './create.js';

let db: DatabaseSync, dataRoot: string, services: Services, usecases: Usecases, events: EventHub;
const input: CreateSessionInput = { id: 'session', worldId: 'world', openingId: 'start', userCharacterId: 'traveler', runtimeConfig: { agentId: 'narrative', apiModelConfigId: 'model' } };

const number = (key: string, value: number) => ({ type: 'number', value, min: 0, max: 100, description: key, rules: { [key]: 'Change with the story.' } });
beforeEach(() => {
  db = openDatabase(':memory:');
  dataRoot = mkdtempSync(join(tmpdir(), 'sr-create-session-'));
  services = createServices(db, dataRoot);
  events = new EventHub();
  usecases = createUsecases({ services, events, transaction: bindTransaction(db) });
  services.models.create({ id: 'model', name: 'Model', providerId: 'provider', modelId: 'model', credentialRef: 'not-read-on-create' });
  services.worlds.create({
    id: 'world', name: 'World', specVersion: '0.8', publication: worldPublication(),
    characters: [{ id: 'traveler', name: '掌柜', user_selectable: true }, { id: 'npc', name: 'NPC' }],
    openings: [{ id: 'start', name: '夜归', content: '{{user.name}}，欢迎回来。{{user.name}}！' }],
    stateDefinition: {
      global: [{ id: "day", ...number('day', 1) }],
      session: [{ id: "visits", ...number('visits', 0) }],
    }, state: { day: 9 },
  });
});
afterEach(() => { vi.restoreAllMocks(); db.close(); rmSync(dataRoot, { recursive: true, force: true }); });

describe('create a ready session', () => {
  it.each([{}, {apiModelConfigId: null}])('selects the newest text option when no default is set (%j)', override => {
    const request = { ...input, runtimeConfig: { agentId: 'narrative', ...override } };
    services.models.create({id:'zzz', name:'A newer vision model', modelId:'vision', providerId:'test', credentialRef:'ref', taskTags:['image-text-to-text']});
    services.models.create({id:'zzzz', name:'Image only', modelId:'image', providerId:'test', credentialRef:'ref', taskTags:['text-to-image']});
    expect(usecases.createSession(request).item.runtimeConfig.apiModelConfigId).toBe('zzz');
  });

  it('binds the global default once and allows an explicit choice at creation', () => {
    const definition = { ...services.agents.require('narrative'), id: 'local-story' };
    services.agents.register(definition);
    services.settings.ensure({defaultApiModelConfigId:null});
    services.settings.update({defaultAgentId:definition.id});
    const created = usecases.createSession({ ...input, runtimeConfig: {} });
    expect(created.item.runtimeConfig.agentId).toBe('local-story');
    expect(services.threads.getRun({sessionId:created.item.id,threadId:'main'}, created.opening.runId).agentId).toBe('local-story');
    const explicit = usecases.createSession({ ...input, id: 'second' });
    expect(explicit.item.runtimeConfig.agentId).toBe('narrative');
    services.settings.update({defaultAgentId:'narrative'});
    expect(services.sessions.require(created.item.id).runtimeConfig.agentId).toBe('local-story');
  });

  it('stores the app default at creation and respects an explicit model', () => {
    services.settings.ensure({defaultApiModelConfigId:'model'});
    services.models.create({id:'other',name:'Other',providerId:'test',modelId:'text',credentialRef:'ref'});
    const first = usecases.createSession({...input, runtimeConfig:{agentId: 'narrative'}}).item;
    expect(first.runtimeConfig.apiModelConfigId).toBe('model');
    expect(usecases.createSession({...input,id:'explicit',runtimeConfig:{agentId: 'narrative',apiModelConfigId:'other'}}).item.runtimeConfig.apiModelConfigId).toBe('other');
    services.settings.update({defaultApiModelConfigId:'other'});
    expect(services.sessions.require(first.id).runtimeConfig.apiModelConfigId).toBe('model');
  });

  it('skips a default that lost its text capability and permits opening without any text model', () => {
    services.settings.ensure({defaultApiModelConfigId:'model'});
    services.models.update('model',{taskTags:['text-to-image']});
    const request = {...input, runtimeConfig:{agentId: 'narrative'}};
    expect(usecases.createSession(request).item.runtimeConfig.apiModelConfigId).toBeNull();
    services.models.create({id:'text',name:'Text',providerId:'test',modelId:'text',credentialRef:'ref'});
    expect(usecases.createSession({...request,id:'new'}).item.runtimeConfig.apiModelConfigId).toBe('text');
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
    expect(services.threads.getEntry({sessionId:'session',threadId:'main'}, result.opening.message.id)!).toMatchObject({sessionId:'session',threadId:'main',seq: 1, parentId: null, type: 'message', role: 'assistant',
      payload: { message: replayAssistant('掌柜，欢迎回来。掌柜！',result.opening.message.timestamp) },
      status: 'complete', extData: {} });
    expect(result.item.runtimeConfig.openingId).toBe('start');
    expect(db.prepare('SELECT count(*) AS n FROM run_data').get()?.n).toBe(0);
    expect(services.worlds.require('world')).toEqual(globalBefore);
    expect(services.threads.getRun({sessionId:'session',threadId:'main'}, result.opening.runId)).not.toHaveProperty('capabilities');
    expect(order).toEqual(['commit', 'event']);
    expect(received).toEqual([{ event: 'session.created', data: { sessionId: 'session', tipEntryId: result.opening.message.id, timestamp: result.opening.message.timestamp, opening: result.opening } }]);
    expect(foreign).not.toHaveBeenCalled();
    expect(services.threads.getEntry({sessionId:'session',threadId:'main'}, result.opening.message.id)!.extData).not.toHaveProperty('origin');
    expect(services.threads.getEntry({sessionId:'session',threadId:'main'}, result.opening.message.id)!).not.toHaveProperty('kind');
    expect(services.threads.listRuns({sessionId:'session',threadId:'main'}).items.find(item => item.id === result.opening.runId)!).toMatchObject({ status: 'completed', finishedAt: result.opening.message.timestamp, messages: [result.opening.message] });
    expect(services.threads.recordedUsage({sessionId:'session',threadId:'main'}).totalTokens).toBe(0);
  });

  it.each(['markdown', 'component'] as const)('keeps %s opening presentation out of the initial assistant message', type => {
    const opening = services.worlds.requireOpening('world', 'start');
    const presentation: Presentation = type === 'markdown'
      ? { type: 'markdown' as const, text: 'PREVIEW_ONLY {{user.name}}' }
      : { type: 'component' as const, component: 'PreviewOnly' };
    services.worlds.update('world', {
      openings: [{ id: opening.id, name: opening.name, content: opening.content, presentation }],
      ui: { components: [{ id: 'PreviewOnly', path: 'sr-asset://components/PreviewOnly.tsx' }] },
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
    expect(db.prepare('SELECT count(*) AS n FROM run_data').get()?.n).toBe(0);
    expect(services.threads.getRun({sessionId:'session',threadId:'main'}, result.opening.runId)).not.toHaveProperty('capabilities');
  });

  it.each([
    { openingId: 'foreign' }, { userCharacterId: 'npc' }, { userCharacterId: 'missing' },
    { runtimeConfig: { ...input.runtimeConfig, agentId: 'missing' } }, { runtimeConfig: { ...input.runtimeConfig, apiModelConfigId: 'missing' } }, { worldId: 'missing' },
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

  it('uses the built-in definition by default and forbids a second opening selector', () => {
    expect(() => usecases.createSession({...input,runtimeConfig:{openingId:'other'}} as CreateSessionInput)).toThrow();
    const result = usecases.createSession({...input, runtimeConfig:{}});
    expect(result.item.runtimeConfig).toMatchObject({agentId:'narrative',openingId:'start'});
  });

  it.each([{ unknown: 1 }, { coins: 999 }, { 'bag.gold': 1 }] as JsonObject[])('rejects invalid initial overrides: %j', initialState => {
    const opening = { id: 'start', name: 'Start', content: 'Hi', state: Object.entries(initialState).map(([id, value]) => ({ id, value })) };
    expect(() => services.worlds.update('world', { openings: [opening] })).toThrow('INVALID_WORLD_CARD');
    expect(services.sessions.get('session')).toBeNull();
  });

  it.each(['INSERT ON sessions','INSERT ON threads','INSERT ON runs','INSERT ON entries','UPDATE OF tip_entry_id ON threads'])(
    'rolls back every opening write and notification when %s fails', statement => {
      const publish=vi.spyOn(events,'publish');
      db.exec(`CREATE TEMP TRIGGER reject_opening BEFORE ${statement} BEGIN SELECT RAISE(ABORT,'opening failed'); END`);
      expect(()=>usecases.createSession(input)).toThrow('opening failed');
      for(const table of ['sessions','threads','runs','entries','run_data']){
        expect(db.prepare('SELECT count(*) AS count FROM '+table).get()?.count).toBe(0);
      }
      expect(services.state.requireGlobal('world')).toEqual({day:9});
      expect(publish).not.toHaveBeenCalled();
    },
  );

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
    expect(services.threads.getHistory({sessionId:'session',threadId:'main'})).toEqual([services.threads.getEntry({sessionId:'session',threadId:'main'}, result.opening.message.id)!]);
    expect(publish).toHaveBeenCalledTimes(1);
  });

  it('keeps runs unclassified and paginates the initial message as an ordinary group', () => {
    const result = usecases.createSession(input);
    for (let index = 0; index < 5; index++) seedMessage(services, 'session', {
      runId: 'run-' + index, type: 'message', role: 'assistant', payload: { message: { role: 'assistant', content: 'Body', timestamp: 1 } },
    }, db);
    const first = services.threads.listRuns({sessionId:'session',threadId:'main'});
    expect(first.items).toHaveLength(5);
    expect(first.items.every(item => item.status === 'completed' && !('kind' in item))).toBe(true);
    const last = services.threads.listRuns({sessionId:'session',threadId:'main'}, { beforeSeq: first.nextSeq! });
    expect(last.items).toHaveLength(1);
    expect(last.items[0]).toMatchObject({ id: result.opening.runId, status: 'completed' });
    expect(last.hasMore).toBe(false);
  });

  it('uses the saved first message and session state in the first user turn', async () => {
    const result = usecases.createSession(input);
    const signal=new AbortController().signal;
    const { prepared } = await usecases.context.prepareTurn({session:result.item,threadId:'main',throughEntryId:result.item.tipEntryId,
      input:'进门',definition:services.agents.require('narrative'),signal});
    const agent=createAgent(services.registry,services.catalog.requireChat('openai','gpt-4o'),async()=>'test');
    const {messages}=await usecases.context.buildMessages(prepared,{agent,signal,stats:{usage:emptyUsage()}});
    expect(messages.filter(message => message.role === 'assistant'))
      .toEqual([replayAssistant('掌柜，欢迎回来。掌柜！',result.opening.message.timestamp)]);
    expect(messages.at(-1)).toMatchObject({role:'user',content:'进门'});
    expect(JSON.stringify(messages)).not.toContain('Change with the story.');
    expect(services.state.getViews({ worldId: 'world', sessionId: 'session' }))
      .toEqual({ global: { day: 9 }, session: { visits: 0 } });
    expect(db.prepare('SELECT count(*) AS n FROM run_data').get()?.n).toBe(0);
  });
});
