import { seedMessage } from '../../testing/run-fixtures.js';
import { promptNode, worldPublication } from '../../testing/fixtures.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../../infrastructure/database/connection.js';
import { createServices, type Services } from '../../app/services.js';
import { narrativeAgent } from '../../testing/fixtures.js';
import { createContextService, createMaterialReader } from './index.js';

let db: DatabaseSync, services: Services, dataRoot: string;
beforeEach(() => {
  db = openDatabase(':memory:');
  dataRoot = mkdtempSync(join(tmpdir(), 'sr-narrative-context-'));
  services = createServices(db, dataRoot);
  services.models.create({ id: 'model', name: 'Model', providerId: 'provider', modelId: 'model', credentialRef: 'ref' });
  services.agents.register({ ...narrativeAgent(), id: 'agent' });
  services.worlds.create({
    id: 'world', specVersion: '0.8', publication: worldPublication(), name: 'World',
    characters: [{ id: 'traveler', name: 'Traveler', user_selectable: true, prompt: 'Traveler prompt' }],
    openings: [{ id: 'start', name: 'Start', content: 'Opening stays unused' }], state: { day: 2 },
  });
  services.sessions.create({
    id: 'session', worldId: 'world', runtimeConfig: { agentId: 'agent', apiModelConfigId: 'model' },
    userCharacterId: 'traveler', state: { reputation: 3 },
  });
});
afterEach(() => { db.close(); rmSync(dataRoot, { recursive: true, force: true }); });

function append(id: string, role: 'user' | 'assistant', content: string) {
  return seedMessage(services, 'session', {
    id, runId: role === 'assistant' && services.threads.getHistory('session').at(-1)?.role === 'user'
      ? services.threads.getHistory('session').at(-1)!.runId : 'run-' + id, type: 'message', role,
    payload: { message: { role, content, timestamp: 100 } },
  }, db);
}

function template(content: string) {
  const definition = narrativeAgent();
  promptNode(definition.nodes, 'main').content = content;
  return definition;
}

function service() { return createContextService(services); }

describe('session context', () => {
  it('expands history with its native roles and keeps custom nodes at their original positions', async () => {
    const agent = narrativeAgent();
    promptNode(agent.nodes, 'main').content = 'Main';
    agent.nodes.splice(agent.nodes.findIndex(node => node.type === 'context'), 0, {
      id: 'before', type: 'template', role: 'system', enabled: true, content: 'Before',
    });
    agent.nodes.push({ id: 'custom', type: 'template', role: 'assistant', enabled: true, content: 'A custom example' });
    append('u0', 'user', 'Past input');
    append('a0', 'assistant', 'Past answer');
    append('current', 'user', 'Current input');
    append('later', 'assistant', 'Later answer');
    const context = service();
    const compiled = await context.prepareSessionMessages('session', { input: { entryId: 'current' }, definition: agent });
    const messages = compiled.rows.map(row => row.message);
    expect(messages.map(item => [item.role, item.content])).toEqual([
      ['system', 'Main'], ['system', 'Before'], ['user', 'Past input'], ['assistant', [{type:'text',text:'Past answer'}]],
      ['user', 'Current input'], ['assistant', 'A custom example'],
    ]);
    expect(messages.filter(item => item.content === 'Current input')).toHaveLength(1);
    expect(compiled.diagnostics.nodes.find(node => node.id === 'context')).toMatchObject({
      kind: 'context', included: true, messageIndexes: [2, 3],
    });
    expect(compiled.diagnostics.nodes.find(node => node.id === 'custom')).toMatchObject({ name: 'custom', messageIndexes: [5] });
    expect(compiled.diagnostics.nodes.some(node => node.id === 'worldState')).toBe(false);
    expect(compiled.diagnostics.messageCount).toBe(messages.length);
    expect(JSON.stringify(compiled.diagnostics)).not.toMatch(/Past input|Past answer|A custom example|Current input/);
  });

  it.each([['en', 'English'], ['ja', '日本語']] as const)('freezes %s and renders only author EJS', async (locale, language) => {
    services.settings.ensure({ locale, defaultApiModelConfigId: null });
    const context = service();
    const snapshot = context.getSessionContext('session');
    services.settings.update({ locale: 'zh-CN' });
    const text = '<%- user.name %>';
    const messages = await context.buildSessionMessages(snapshot,
      { definition: template('<%- system.language %> <%- user.name %> <%- user.input %>'), input: { text } });
    expect(messages.map(message => message.content)).toEqual([language + ' Traveler ' + text, text]);
    expect(services.sessions.require('session').tipEntryId).toBeNull();
  });

  it('rebuilds the same snapshot with an independently selected agent', async () => {
    const context = service();
    append('u', 'user', 'question');
    append('a', 'assistant', 'answer');
    const snapshot = context.getSessionContext('session');
    const agent = narrativeAgent('Alternate');
    promptNode(agent.nodes, 'main').content = 'Alternate <%- user.input %>';
    services.agents.register({ ...agent, id: 'alternate' });
    const messages = await context.buildSessionMessages(snapshot, { definition: services.agents.require('alternate') });
    expect(messages.map(message => message.content)).toEqual(['Alternate ', 'question', [{type:'text',text:'answer'}]]);
    await expect(context.buildSessionMessages(snapshot, { input: { entryId: 'u' } })).rejects.toMatchObject({ code: 'INVALID_NARRATIVE_HISTORY' });
    expect(services.sessions.require('session').runtimeConfig.agentId).toBe('agent');
  });

  it('keeps the keyword scan independent of retained history and counts rendered UTF-8 bytes', async () => {
    services.worlds.update('world', { lorebook: { entries: [{ id: 'port', title: '港口',
      prompt: '渔船🙂', load: { mode: 'on_mention', keywords: ['码头'] } }] } });
    append('past', 'assistant', '码头');
    append('user', 'user', '继续');
    const context = service();
    const snapshot = context.getSessionContext('session');
    const prepared = await context.prepareSessionMessages({ ...snapshot, historyEntries: snapshot.historyEntries.slice(-1),
      summary: '昨日抵达', summaryEntryId: 'summary' }, { input: { entryId: 'user' } });
    expect(prepared.rows.map(row => row.source)).toEqual(['summary', 'input', 'material']);
    expect(prepared.loadedMaterials.map(item => item.id)).toEqual(['port']);
    expect(prepared.rows.at(-1)?.material).toEqual({ kind: 'lorebook', id: 'port' });
    expect(Object.values(prepared.composition).reduce((sum, size) => sum + size, 0)).toBe(
      prepared.rows.reduce((sum, row) => sum + Buffer.byteLength(String(row.message.content)) + 16, 0));
  });

  it('resolves literal input against the latest history without deduplicating text or writing it', async () => {
    const context = service();
    append('u', 'user', '继续');
    append('a', 'assistant', '掌柜点头。');
    const options = { definition: template('输入：<%- user.input %>'), input: { text: '继续' } };
    const messages = await context.buildSessionMessages('session', options);
    expect(messages.map(message => message.content)).toEqual(['输入：继续', '继续', [{type:'text',text:'掌柜点头。'}], '继续']);
    expect(services.sessions.require('session').tipEntryId).toBe('a');
    const atUser = await context.buildSessionMessages('session', { ...options, input: { entryId: 'u' } });
    expect(atUser.map(message => message.content)).toEqual(['输入：继续', '继续']);
    await expect(context.buildSessionMessages('session', { input: { entryId: 'a' } }))
      .rejects.toMatchObject({ code: 'INVALID_NARRATIVE_HISTORY' });
  });

  it('uses the turn environment for matched and on-demand material bodies', async () => {
    const prompt = '<%- characters[0].name %> / <%- user.input %> / <%- yaml(resources).trim() %>';
    services.worlds.update('world', { lorebook: { entries: [
      { id: 'matched', title: 'Matched', load: { mode: 'on_mention', keywords: ['Traveler'] }, prompt },
      { id: 'lookup', title: 'Lookup', load: { mode: 'on_demand', description: 'Read me' }, prompt },
    ] } });
    const context = service(), snapshot = context.getSessionContext('session');
    const input = await context.renderTemplate(snapshot, '<%- user.name %>');
    const turn = await context.prepareSessionMessages(snapshot, {input: {text: input}});
    expect(turn.loadedMaterials[0]?.text).toContain('Traveler / Traveler / []');
    const reader = createMaterialReader(snapshot, turn.environment);
    expect((await reader.read(['lookup']))[0]?.material?.text).toContain('Traveler / Traveler / []');
  });

  it('treats explicit messages and input as data and renders only receiving templates', async () => {
    const text = '<% const n = 2; %><%- n %>';
    const result = await service().prepareMessages(template('<%- user.input %>'), text,
      [{source:'history', message:{role:'user', content:text, timestamp:0}}], undefined, 'session');
    expect(result.rows.map(row => row.message.content)).toEqual([text, text, text]);
    expect(result.rows.map(row => row.source)).toEqual(['system','history','input']);
  });

  it('positions each native slot independently and rejects unplaceable caller context', async () => {
    const context = service();
    const definition = narrativeAgent();
    definition.contextProviders = [];
    definition.nodes = [
      { type: 'summary', id: 'note' },
      { type: 'template', id: 'instruction', role: 'system', content: 'Review.' },
      { type: 'history', id: 'thread' },
      { type: 'input', id: 'task' },
    ];
    const rows = [
      { source: 'summary' as const, message: { role: 'system' as const, content: 'Past', timestamp: 1 } },
      { source: 'history' as const, message: { role: 'assistant' as const, content: 'Now', timestamp: 2 } },
    ];
    const prepared = await context.prepareMessages(definition, 'Next', rows, undefined, undefined, undefined, 'thread');
    expect(prepared.rows.map(row => row.message.content)).toEqual(['Past', 'Review.', 'Now', 'Next']);
    await expect(context.prepareMessages(definition, 'Next', rows)).rejects.toThrow('Provided context has no insertion point');
    definition.nodes.splice(2, 0, {type:'messages',id:'additional'});
    const borrowed = await context.prepareMessages(definition, 'Next', rows);
    expect(borrowed.rows.map(row => row.message.content)).toEqual(['Review.', 'Past', 'Now', 'Next']);
  });

  it('rejects invalid template references and cancelled preparation without a write', async () => {
    const context = service(), snapshot = context.getSessionContext('session');
    await expect(context.buildSessionMessages(snapshot, { definition: template('<%- state.update.message %>') }))
      .rejects.toMatchObject({ code: 'INVALID_NARRATIVE_TEMPLATE' });
    await expect(context.buildSessionMessages(snapshot, { signal: AbortSignal.abort() })).rejects.toThrow();
    expect(services.sessions.require('session').tipEntryId).toBeNull();
  });
});
