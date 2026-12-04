import { selectNarrativeMaterials } from './stages/activation/index.js';
import { seedMessage } from '../../testing/run-fixtures.js';
import { promptNode, worldPublication } from '../../testing/fixtures.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../../infrastructure/database/connection.js';
import { createServices, type Services } from '../../services.js';
import { narrativePreset, withEmptyModelNotes } from '../../testing/fixtures.js';
import { restoreContextHistory, projectContextMessages, historyBoundaries } from './stages/history/index.js';
import { sourceHash } from './stages/compact/saved-summary.js';
import { summaryNarrative, summaryRequest } from './stages/compact/summary-request.js';
import { compactHistory as compactCandidateHistory, type Summarize } from './stages/compact/index.js';
import { renderContext } from './stages/render/index.js';
import { captureContextSources, type ContextSnapshot } from './stages/capture/index.js';
import { assembleContext } from './stages/assemble/index.js';
import { estimateInputTokens } from './stages/compact/estimate.js';

let db: DatabaseSync, services: Services, dataRoot: string;
const model = { contextWindow: 64000, maxTokens: 8192 };
beforeEach(() => {
  db = openDatabase(':memory:');
  dataRoot = mkdtempSync(join(tmpdir(), 'sr-narrative-context-'));
  services = createServices(db, dataRoot);
  services.models.create({ id: 'model', name: 'Model', providerId: 'provider', modelId: 'model', credentialRef: 'ref' });
  services.presets.create({ ...narrativePreset(), id: 'preset' });
  services.worlds.create({
    id: 'world', specVersion: '0.5', publication: worldPublication(), name: 'World',
    characters: [{ id: 'traveler', name: 'Traveler', user_selectable: true, prompt: 'Traveler prompt' }],
    openings: [{ id: 'start', name: 'Start', content: 'Opening stays unused' }], state: { day: 2 },
  });
  services.sessions.create({
    id: 'session', worldId: 'world', runtimeConfig: { narrativePresetId: 'preset', apiModelConfigId: 'model' },
    userCharacterId: 'traveler', state: { reputation: 3 },
  });
});
afterEach(() => { db.close(); rmSync(dataRoot, { recursive: true, force: true }); });

function append(id: string, role: 'user' | 'assistant', content: string) {
  return seedMessage(services, 'session', {
    id, runId: role === 'assistant' && services.sessions.getHistory('session').at(-1)?.role === 'user'
      ? services.sessions.getHistory('session').at(-1)!.runId : 'run-' + id, type: 'message', role,
    payload: { message: { role, content, timestamp: 100 } },
  });
}
function captureContext(deps: Parameters<typeof captureContextSources>[0] & { sessions: Services['sessions'] }, sessionId: string) {
  const captured = captureContextSources(deps, sessionId);
  return { ...captured, ...restoreContextHistory(deps.sessions, captured.session) };
}
function capture(inputText = 'Current input') {
  append('current-user', 'user', inputText);
  return selectCapturedMaterials();
}
function selectCapturedMaterials() {
  const snapshot = captureContext(services, 'session');
  const materials = selectNarrativeMaterials({ ...snapshot, userCharacterId: snapshot.session.userCharacterId }, services.state);
  return { ...snapshot, materials };
}

function ordinaryMessages(compiled: Awaited<ReturnType<typeof compileNarrativeContext>>) {
  const indexes = compiled.diagnostics.nodes.filter(node => node.kind !== 'postprocess').flatMap(node => node.messageIndexes);
  return indexes.map(index => compiled.messages[index]!);
}

async function compileNarrativeContext(snapshot: ReturnType<typeof selectCapturedMaterials>, selectedModel: typeof model) {
  return assembleContext(snapshot, await renderContext(snapshot, snapshot.materials), selectedModel);
}

function compileWithHistory(snapshot: ContextSnapshot, selectedModel: typeof model, state: Pick<Services['state'], 'evaluateWhen'>) {
  return async (historyEntries: ContextSnapshot['historyEntries'], summary: string) => {
    const input = { ...snapshot, historyEntries, ...projectContextMessages(historyEntries), summary };
    const materials = selectNarrativeMaterials({ ...input, userCharacterId: snapshot.session.userCharacterId }, state);
    return compileNarrativeContext({ ...input, materials }, selectedModel);
  };
}

function planContext(snapshot: ContextSnapshot, selectedModel: typeof model, state: Pick<Services['state'], 'evaluateWhen'>) {
  return compactHistory(snapshot, selectedModel, state, async () => ({ ok: false }), new AbortController().signal);
}
async function compactHistory(snapshot: ContextSnapshot, selectedModel: typeof model,
  state: Pick<Services['state'], 'evaluateWhen'>, summarize: Summarize, signal: AbortSignal) {
  const materials = selectNarrativeMaterials({ ...snapshot, userCharacterId: snapshot.session.userCharacterId }, state);
  const rendered = await renderContext(snapshot, materials, signal);
  const result = await compactCandidateHistory(snapshot, rendered, selectedModel, summarize, signal);
  return { ...result, compiled: assembleContext(snapshot, rendered, selectedModel) };
}

describe('compiled context composition', () => {
  it.each([['zh-CN', '简体中文'], ['en', 'English'], ['ja', '日本語']] as const)('keeps %s for every history candidate and expands it only in preset source text', async (locale, language) => {
    services.settings.ensure({ locale, defaultPresetId: null, defaultApiModelConfigId: null });
    services.worlds.update('world', {
      characters: [{ id: 'traveler', name: 'Traveler', user_selectable: true, prompt: 'Author {{system.language}}' }],
    });
    append('prior', 'assistant', 'Earlier reply');
    const snapshot = capture('Input <%- system.language %>');
    promptNode(snapshot.preset.config.nodes, 'main').prompt = 'Language=<%- system.language %>';
    promptNode(snapshot.preset.config.nodes, 'characterInfo').prompt = '<%- characters.find(r => r.id === "traveler").prompt %>';
    services.settings.update({ locale: 'zh-CN' });

    const evaluate = compileWithHistory(snapshot, model, services.state);
    for (const entries of [snapshot.historyEntries, snapshot.historyEntries.slice(1)]) {
      const compiled = await evaluate(entries, '');
      expect(compiled.messages[0]?.content).toBe('Language=' + language);
      expect(compiled.messages.map(message => message.content)).toContain('Author {{system.language}}');
      expect(compiled.messages.map(message => message.content)).toContain('Input <%- system.language %>');
    }
    expect(captureContext(services, 'session').locale).toBe('zh-CN');
  });

  it('recomputes visible character content for independent history inputs and retains all identities and sprites', async () => {
    services.worlds.update('world', { characters: [
      { id: 'traveler', name: 'Traveler', user_selectable: true, prompt: 'Known at the harbor',
        load: { mode: 'on_mention', keywords: ['harbor'] } },
    ], resources: [{ id: 'default', type: 'sprite', characterId: 'traveler', prompt: 'Travel clothes', asset: 'sr-asset://assets/traveler.png' }] });
    append('prior', 'assistant', 'harbor');
    const snapshot = capture('continue');
    promptNode(snapshot.preset.config.nodes, 'main').prompt = '<%- user.id %>/<%- user.name %>';
    promptNode(snapshot.preset.config.nodes, 'characterInfo').prompt = '<%- JSON.stringify(characters, null, 4) %>';
    const evaluate = compileWithHistory(snapshot, model, services.state);
    for (const [entries, content] of [[snapshot.historyEntries, true], [snapshot.historyEntries.slice(-1), false]] as const) {
      const compiled = await evaluate(entries, '');
      expect(compiled.messages[0]?.content).toBe('traveler/Traveler');
      expect(JSON.parse(compiled.messages[1]!.content)).toEqual([{ id: 'traveler', name: 'Traveler',
        ...(content ? { prompt: 'Known at the harbor' } : {}) }]);
      expect(compiled.estimatedInputTokens).toBe(estimateInputTokens(compiled.messages));
    }
  });

  it('reuses inherited state across candidates and reads committed changes on the next request', async () => {
    const token = '<%- state.run.find(r => r.id === \"coins\").value %>';
    services.worlds.update('world', {
      characters: [{ id: 'traveler', name: 'Traveler', user_selectable: true, prompt: '角色=' + token }],
      stateDefinition: {
        run: [
          { id: "coins", type: 'string', value: '', description: 'Coins', rules: { coins: 'Coins' } },
        ],
      },
    });
    append('prior', 'assistant', 'gate');
    const value = '{{user.name}}' + '金'.repeat(2048);
    services.sessions.setRunState('session', 'run-prior', [{ id: 'coins', value }]);
    const snapshot = capture(token);
    promptNode(snapshot.preset.config.nodes, 'main').prompt = '<%- characters.find(r => r.id === "traveler").prompt %>；预设=' + token;
    promptNode(snapshot.preset.config.nodes, 'actionSuggestions').prompt = '建议=' + token + '。';
    services.sessions.setRunState('session', 'run-current-user', [{ id: 'coins', value: 'new value' }]);
    const evaluate = compileWithHistory(snapshot, model, services.state);
    const full = await evaluate(snapshot.historyEntries, '');
    const trimmed = await evaluate(snapshot.historyEntries.slice(1), '');
    expect(full.messages[0]!.content).toBe('角色=' + value + '；预设=' + value);
    expect(full.messages.at(-2)!.content).toBe('建议=' + value + '。');
    expect(trimmed.messages[0]!.content).toBe(full.messages[0]!.content);
    expect(trimmed.messages.at(-2)!.content).toBe(full.messages.at(-2)!.content);
    expect(ordinaryMessages(trimmed).at(-1)!.content).toBe(token);
    expect(trimmed.allowedStateUpdateRoots).toEqual(['coins']);
    const next = selectCapturedMaterials();
    promptNode(next.preset.config.nodes, 'main').prompt = token;
    expect((await compileNarrativeContext(next, model)).messages[0]!.content).toBe('new value');
    expect(full.estimatedInputTokens).toBeGreaterThan(trimmed.estimatedInputTokens);
    for (const compiled of [full, trimmed]) {
      expect(Object.values(compiled.context.contextComposition).reduce((sum, size) => sum + size, 0))
        .toBe(compiled.messages.reduce((sum, item) => sum + Buffer.byteLength(item.content) + 16, 0));
    }
  });

  it('places the summary first and preserves dialogue order before the pending user input', async () => {
    append('u1', 'user', 'First question');
    append('a1', 'assistant', 'First answer');
    append('u2', 'user', 'Second question');
    append('a2', 'assistant', 'Second answer');
    const snapshot = capture('Pending input');
    snapshot.materials.context.summary = 'Earlier events';
    const compiled = await compileNarrativeContext(snapshot, model);
    const emitted = (id: string) => compiled.diagnostics.nodes.find(n => n.id === id)!.messageIndexes.map(i => compiled.messages[i]!);
    expect(emitted('context').map(m => [m.role,m.content])).toEqual([
      ['system','Earlier events'], ['user','First question'], ['assistant',withEmptyModelNotes('First answer')],
      ['user','Second question'], ['assistant',withEmptyModelNotes('Second answer')],
    ]);
    expect(emitted('userInput')[0]?.content).toBe('Pending input');
    expect(compiled.estimatedInputTokens).toBe(estimateInputTokens(compiled.messages));
    expect(Object.values(compiled.context.contextComposition).reduce((sum, bytes) => sum + bytes, 0))
      .toBe(compiled.messages.reduce((sum, m) => sum + Buffer.byteLength(m.content) + 16, 0));
  });

  it('counts emitted UTF-8 text by source, including framing, without counting skipped nodes', async () => {
    append('prior', 'assistant', '历史🙂');
    const snapshot = capture('输入');
    snapshot.materials.context.summary = '摘要';
    snapshot.materials.bodies[0]!.prompt = '角色';
    promptNode(snapshot.preset.config.nodes, 'main').prompt = '规则<%- characters.find(r => r.id === "traveler").prompt %>';
    promptNode(snapshot.preset.config.nodes, 'userInput').prompt = '问题：<%- user.input %>';
    promptNode(snapshot.preset.config.nodes, 'characterInfo').prompt = ' \n ';
    Object.assign(promptNode(snapshot.preset.config.nodes, 'worldInfo'), {
      enabled: false, prompt: 'This node is disabled.',
    });
    const compiled = await compileNarrativeContext(snapshot, model);
    expect(ordinaryMessages(compiled).map(message => message.content)).toEqual(['规则角色', '摘要', withEmptyModelNotes('历史🙂'), '问题：输入']);
    const bytes = (value: string) => Buffer.byteLength(value, 'utf8');
    expect(compiled.context).toEqual({
      apiModelConfigId: 'model', contextWindowTokens: model.contextWindow,
      contextComposition: {
        systemBytes: bytes('规则角色') + compiled.messages.slice(-3).reduce((size, item) => size + bytes(item.content), 0) + 5 * 16,
        summaryBytes: bytes('摘要') + 16,
        historyBytes: bytes(withEmptyModelNotes('历史🙂') + '问题：输入') + 16,
      },
    });
    expect(Object.values(compiled.context.contextComposition).reduce((total, count) => total + count, 0))
      .toBe(compiled.messages.reduce((total, message) => total + bytes(message.content) + 16, 0));
  });
});

describe('synchronous session snapshot', () => {
  it('supports an empty pre-submit tip without repeating the saved input or applying an opening', async () => {
    const snapshot = capture();
    const compiled = await compileNarrativeContext(snapshot, model);
    expect(snapshot.history).toEqual([]);
    expect(snapshot.state.views).toEqual({ global: {}, session: {}, run: {} });
    expect(ordinaryMessages(compiled)).toEqual([{ role: 'user', content: 'Current input', timestamp: 0 }]);
    expect(services.sessions.getHistory('session')).toHaveLength(1);
    expect(snapshot.materials.context.summary).toBe('');
  });

  it('reads run state at the actual tip and captures objects independent of later edits', () => {
    services.worlds.update('world', { stateDefinition: { run: [{ id: 'coins', type: 'number', value: 0, description: 'Coins' }] } });
    append('prior', 'assistant', 'Previous answer');
    services.sessions.setRunState('session', 'run-prior', [{ id: 'coins', value: 5 }]);
    const snapshot = capture();
    services.worlds.update('world', { name: 'Changed', characters: [{ id: 'traveler', name: 'Different', user_selectable: true }] });
    services.sessions.setRunState('session', 'run-prior', [{ id: 'coins', value: 99 }]);
    db.prepare('UPDATE entries SET payload=? WHERE id=?').run(JSON.stringify({ message: { role: 'assistant', content: 'Edited', timestamp: 100 } }), 'prior');
    expect(snapshot.world.name).toBe('World');
    expect(snapshot.history.map(item => item.text)).toEqual(['Previous answer']);
    expect(snapshot.state.views.run).toEqual({ coins: 5 });
    expect(snapshot.materials.data.user.name).toBe('Traveler');
    expect(services.sessions.getRunState('session', 'run-current-user')).toEqual([{ id: 'coins', value: 5 }]);
  });

  it('captures a committed compaction separately without treating it as a visible history message', () => {
    append('opening', 'assistant', 'Opening');
    seedMessage(services, 'session', { id: 'summary', runId: 'run-opening', type: 'compaction', role: null, payload: { summary: 'Earlier' } });
    const captured = capture();
    expect(captured.history.map(message => message.text)).toEqual(['Opening']);
    expect(captured.historyEntries.map(entry => entry.id)).toEqual(['opening', 'current-user']);
    expect(captured.summaryEntryId).toBeNull();
    expect(services.sessions.require('session').tipEntryId).toBe('current-user');
  });

  it('rejects mismatched history roles rather than replacing malformed data with an empty message', () => {
    seedMessage(services, 'session', {
      id: 'bad', runId: 'bad', type: 'message', role: 'assistant',
      payload: { message: { role: 'assistant', content: 'Mismatch', timestamp: 100 } },
    });
    db.prepare("UPDATE entries SET role='user' WHERE id='bad'").run();
    expect(() => capture()).toThrow('INVALID_NARRATIVE_HISTORY');
    expect(services.sessions.getEntry('session', 'current-user')).not.toBeNull();
  });

  it('uses only visible assistant body for prompt history and material activation', async () => {
    append('prior-user', 'user', 'Previous input');
    seedMessage(services, 'session', {
      id: 'answer', runId: 'run-prior-user', type: 'message', role: 'assistant',
      payload: { message: {
        role: 'assistant', content: 'Visible harbor', timestamp: 100,
        reasoning_content: 'reasoning-secret',
        tool_calls: [{ index: 0, id: 'call-1', type: 'function', function: { name: 'lookup', arguments: '{"place":"tool-secret"}' } }],
      } },
    });
    services.worlds.update('world', { lorebook: { entries: [
      { id: 'visible', prompt: 'Visible lore', load: { mode: 'on_mention', keywords: ['harbor'] } },
      { id: 'reasoning', prompt: 'Reasoning must not activate', load: { mode: 'on_mention', keywords: ['reasoning-secret'] } },
      { id: 'tool', prompt: 'Tool arguments must not activate', load: { mode: 'on_mention', keywords: ['tool-secret'] } },
    ] } });
    const snapshot = capture(), compiled = await compileNarrativeContext(snapshot, model);
    expect(snapshot.history).toEqual([
      { id: 'prior-user', role: 'user', text: 'Previous input', timestamp: 100 },
      { id: 'answer', role: 'assistant', text: 'Visible harbor', timestamp: 100 },
    ]);
    expect(ordinaryMessages(compiled)).toEqual([
      { role: 'user', content: 'Previous input', timestamp: 100 },
      { role: 'assistant', content: withEmptyModelNotes('Visible harbor'), timestamp: 100 },
      { role: 'user', content: 'Current input', timestamp: 0 },
    ]);
    expect(snapshot.materials.bodies.filter(item => item.group === 'lore').map(item => item.prompt)).toEqual(['Visible lore']);
    expect(services.sessions.getEntry('session', 'answer')!.payload.message).toMatchObject({
      reasoning_content: 'reasoning-secret', tool_calls: [{ function: { arguments: '{"place":"tool-secret"}' } }],
    });
  });

  it.each([
    { name: 'reasoning only', content: '', reasoning_content: 'hidden-trigger', tool_calls: [] },
    {
      name: 'tool request only', content: '  ', reasoning_content: '',
      tool_calls: [{ index: 0, id: '', type: 'function', function: { name: '', arguments: '{"query":"hidden-trigger' } }],
    },
  ])('keeps a $name entry in storage while omitting an empty model turn and activation text', async ({ content, reasoning_content, tool_calls }) => {
    append('prior-user', 'user', 'Previous input');
    const message = { role: 'assistant', content, reasoning_content, tool_calls, timestamp: 101 };
    seedMessage(services, 'session', {
      id: 'partial', runId: 'run-prior-user', type: 'message', role: 'assistant', payload: { message },
    });
    services.worlds.update('world', { stateDefinition: { run: [{ id: 'coins', type: 'number', value: 0, description: 'Coins' }] } });
    services.sessions.setRunState('session', 'run-prior-user', [{ id: 'coins', value: 9 }]);
    services.worlds.update('world', { lorebook: { entries: [
      { id: 'hidden', prompt: 'Must stay inactive', load: { mode: 'on_mention', keywords: ['hidden-trigger'] } },
    ] } });
    const snapshot = capture(), compiled = await compileNarrativeContext(snapshot, model);
    expect(snapshot.history).toEqual([{ id: 'prior-user', role: 'user', text: 'Previous input', timestamp: 100 }]);
    expect(ordinaryMessages(compiled)).toEqual([
      { role: 'user', content: 'Previous input', timestamp: 100 },
      { role: 'user', content: 'Current input', timestamp: 0 },
    ]);
    expect(snapshot.materials.data.lorebook.entries.length).toBe(0);
    expect(snapshot.state.views.run).toEqual({ coins: 9 });
    expect(services.sessions.getHistory('session').map(entry => entry.id)).toEqual(['prior-user', 'partial', 'current-user']);
    expect(services.sessions.getEntry('session', 'partial')!.payload).toEqual({ message });
  });

  it('does not fall back to defaults when a bound model reference is missing', () => {
    capture();
    const missing = { ...services, models: { require: () => { throw new Error('MODEL_CONFIG_NOT_FOUND'); } } };
    expect(() => captureContext(missing, 'session')).toThrow('MODEL_CONFIG_NOT_FOUND');
  });

  it('keeps an answered user in chronological history instead of moving it after the assistant', async () => {
    append('current-user', 'user', 'Current input');
    append('other', 'assistant', 'Other append');
    const snapshot = selectCapturedMaterials();
    expect(snapshot.inputEntryId).toBeNull();
    expect(snapshot.inputText).toBe('');
    expect(ordinaryMessages((await compileNarrativeContext(snapshot, model))).map(message => message.content))
      .toEqual(['Current input', withEmptyModelNotes('Other append')]);
  });
});

describe('core narrative compilation', () => {
  it('expands history with its native roles and keeps custom nodes at their original positions', async () => {
    const preset = services.presets.require('preset');
    promptNode(preset.config.nodes, 'main').prompt = 'Main';
    preset.config.nodes.splice(preset.config.nodes.findIndex(node => node.kind === 'context'), 0, {
      id: 'before', name: 'Before', kind: 'custom', role: 'system', enabled: true, prompt: 'Before',
    });
    preset.config.nodes.splice(preset.config.nodes.findIndex(node => node.id === 'userInput'), 0, { id: 'custom', name: 'Custom', kind: 'custom', role: 'assistant', enabled: true, prompt: 'A custom example' });
    services.presets.update('preset', { config: preset.config });
    append('u0', 'user', 'Past input');
    append('a0', 'assistant', 'Past answer');
    const compiled = await compileNarrativeContext(capture(), model);
    expect(ordinaryMessages(compiled).map(item => [item.role, item.content])).toEqual([
      ['system', 'Main'], ['system', 'Before'], ['user', 'Past input'], ['assistant', withEmptyModelNotes('Past answer')],
      ['assistant', 'A custom example'], ['user', 'Current input'],
    ]);
    expect(compiled.messages.filter(item => item.content === 'Current input')).toHaveLength(1);
    expect(compiled.diagnostics.nodes.find(node => node.id === 'context')).toMatchObject({
      kind: 'context', included: true, messageIndexes: [2, 3],
    });
    expect(compiled.diagnostics.nodes.find(node => node.id === 'custom')).toMatchObject({ name: 'Custom', messageIndexes: [4] });
    expect(compiled.diagnostics.nodes.find(node => node.id === 'worldState')).toMatchObject({
      source: 'preset', included: false, reason: 'empty', messageIndexes: [],
    });
    expect(compiled.diagnostics.nodes.find(node => node.id === 'actionSuggestions')).toMatchObject({
      source: 'preset', included: true, messageIndexes: [7],
    });
    expect(compiled.diagnostics.nodes.at(-1)).toMatchObject({ id: 'characterSprite', source: 'preset', messageIndexes: [8] });
    expect(compiled.diagnostics.messageCount).toBe(compiled.messages.length);
    expect(JSON.stringify(compiled.diagnostics)).not.toMatch(/Past input|Past answer|A custom example|Current input/);

  });

  it('preserves saved capability and custom node order, with history notes confined to native history', async () => {
    const config = services.presets.getDefault().config;
    const sprite = config.nodes.splice(config.nodes.findIndex(node => node.id === 'characterSprite'), 1)[0]!;
    config.nodes.splice(config.nodes.findIndex(node => node.id === 'stateUpdate'), 0, sprite);
    for (const node of config.nodes) if (node.kind === 'postprocess') node.prompt = node.name;
    const custom = { id: 'tail', name: 'Tail', kind: 'custom', role: 'system', enabled: true, prompt: '末尾' } as const;
    config.nodes.splice(config.nodes.findIndex(node => node.id === 'actionSuggestions'), 0, { ...custom, id: 'middle', prompt: '中间' });
    config.nodes.push(custom);
    services.presets.update('preset', { config });
    append('prior', 'assistant', 'Earlier story');
    const compiled = await compileNarrativeContext(capture(), model);
    expect(compiled.messages.slice(-5).map(({ role, content }) => [role, content])).toEqual(
      ['角色立绘', '状态更新', '中间', '行动建议', '末尾'].map(content => ['system', content]));
    expect(compiled.messages.find(message => message.role === 'assistant')?.content).toBe(withEmptyModelNotes('Earlier story'));
    expect(compiled.diagnostics.nodes.map(node => node.id)).toEqual(config.nodes.map(node => node.id));
    expect(compiled.allowedStateUpdateRoots).toEqual([]);
  });

  it('renders the state node for empty scopes and literal prompts', async () => {
    const snapshot = capture();
    const node = promptNode(snapshot.preset.config.nodes, 'worldState');
    for (const [prompt, expected] of [['<%- JSON.stringify(state.run, null, 4) %>', '[]'], ['固定说明', '固定说明']] as const) {
      node.prompt = prompt;
      const candidate = await compileNarrativeContext(snapshot, model);
      const index = candidate.diagnostics.nodes.find(item => item.id === 'worldState')!.messageIndexes[0]!;
      expect(candidate.messages[index]?.content).toBe(expected);
      expect(candidate.allowedStateUpdateRoots).toEqual([]);
    }
  });

  it('renders read-only scopes in the world state node and custom prompts without authorizing state updates', async () => {
    const field = (key: string) => ({ type: 'number', value: 0, description: key, rules: { [key]: 'Rule' } });
    services.worlds.update('world', { stateDefinition: { global: [{ id: "day", ...field('day') }], session: [{ id: "reputation", ...field('reputation') }] } });
    const config = services.presets.require('preset').config;
    promptNode(config.nodes, 'worldState').prompt = '<%- JSON.stringify(state.global, null, 4) %> <%- JSON.stringify(state.session, null, 4) %>';
    config.nodes.push({ id: 'custom', name: 'Profile', kind: 'custom', role: 'system', enabled: true,
      prompt: 'Profile <%- JSON.stringify(state.session, null, 4) %>' });
    services.presets.update('preset', { config });
    append('prior', 'assistant', 'Past answer');
    const snapshot = capture();
    const compiled = await compileNarrativeContext(snapshot, model);
    expect(compiled.allowedStateUpdateRoots).toEqual([]);
    expect(compiled.messages.find(item => item.content.startsWith('Profile'))?.content).toContain('"value": 3');
    const facts = compiled.messages.find(item => item.content.includes('"value": 2'))!;
    expect(facts.content).toContain('"value": 3');
    expect(compiled.messages.at(-1)!.content).not.toContain('state_update');
    expect(compiled.messages.find(item => item.role === 'assistant')?.content).toContain('<state_update>');
    expect(compiled.diagnostics.nodes.find(node => node.id === 'worldState')?.included).toBe(true);

    promptNode(snapshot.preset.config.nodes, 'worldState').prompt = 'Global only <%- JSON.stringify(state.global, null, 4) %>';
    const customized = (await compileNarrativeContext(snapshot, model)).messages.find(item => item.content.startsWith('Global only'))!.content;
    expect(customized).toContain('Global only');
    expect(customized).not.toContain('"value": 3');
  });

  it('compiles over-budget candidates without trimming or rejecting them before context policy runs', async () => {
    for (let index = 0; index < 7; index++) {
      append('u' + index, 'user', 'Input ' + index);
      append('a' + index, 'assistant', 'Answer ' + index);
    }
    const snapshot = capture(), rolling = await compileNarrativeContext(snapshot, model);
    snapshot.preset.config.contextStrategy.strategy = 'sliding_window';
    const sliding = await compileNarrativeContext(snapshot, model);
    expect(sliding.messages).toEqual(rolling.messages);
    expect(sliding.messages).toHaveLength(18);
    snapshot.preset.config.contextStrategy.maxContextTokens = sliding.estimatedInputTokens - 1;
    const over = await compileNarrativeContext(snapshot, model);
    expect(over.estimatedInputTokens).toBeGreaterThan(over.inputBudget);
    expect(snapshot.history).toHaveLength(14);
  });

  it('includes declared capability instructions in the real budget without mixing them into history or summaries', async () => {
    const preset = services.presets.getDefault();
    promptNode(preset.config.nodes, 'stateUpdate').prompt =
      "Balance for <%- user.name %>: <%- state.run.find(r => r.id === 'coins').value %> coins";
    services.presets.update('preset', { config: preset.config });
    services.worlds.update('world', { stateDefinition: { run: [{ id: "coins", type: 'number', value: 5, description: 'Coins', rules: { coins: 'Track spending' } }] } });
    append('prior', 'assistant', 'Earlier visible story');
    services.sessions.setRunState('session', 'run-prior', [{ id: 'coins', value: 5 }]);
    const snapshot = capture(), compiled = await compileNarrativeContext(snapshot, model);
    const [state, actions, sprites] = compiled.messages.slice(-3);
    expect(compiled.allowedStateUpdateRoots).toEqual(['coins']);
    expect(state).toMatchObject({ role: 'system', content: 'Balance for Traveler: 5 coins' });
    expect(actions?.content).toContain('<action_suggestions>');
    expect(sprites?.content).toContain('<character_sprite>');
    expect(compiled.messages.some(message => message.content.includes('Traveler prompt'))).toBe(true);
    expect(compiled.messages.map(message => message.content).join('\n')).not.toContain(preset.config.contextStrategy.summaryPrompt);
    expect(compiled.estimatedInputTokens).toBe(estimateInputTokens(compiled.messages));
    expect(compiled.estimatedInputTokens).toBeGreaterThan(estimateInputTokens(ordinaryMessages(compiled)));
    expect(snapshot.history.map(message => message.text)).toEqual(['Earlier visible story']);
    expect(snapshot.materials.context.summary).toBe('');
  });

  it.each(['main', 'actionSuggestions'])('rejects an obsolete state selector when compiling %s', async id => {
    const snapshot = capture();
    promptNode(snapshot.preset.config.nodes, id).prompt = '<%- state.update.message %>';
    await expect(compileNarrativeContext(snapshot, model)).rejects.toThrow('INVALID_NARRATIVE_TEMPLATE');
  });

  it('emits no placeholder for an empty window and a single system message for summary-only context', async () => {
    const snapshot = capture();
    for (const summary of ['', 'Recap']) {
      snapshot.materials.context = { history: [], summary };
      const compiled = await compileNarrativeContext(snapshot, model);
      const positions = compiled.diagnostics.nodes.find(n => n.kind === 'context')!.messageIndexes;
      expect(positions.map(index => compiled.messages[index])).toEqual(summary ? [{ role: 'system', content: summary, timestamp: 0 }] : []);
    }
  });

  it('leaves substituted input literal and handles escaped template delimiters', async () => {
    const preset = services.presets.require('preset');
    promptNode(preset.config.nodes, 'main').prompt = 'Literal <%%- user.name %> and <%- user.name %>';
    services.presets.update('preset', { config: preset.config });
    const input = '{{context.messages}} <sr_extensions>literal</sr_extensions>';
    const compiled = await compileNarrativeContext(capture(input), model);
    expect(compiled.messages[0]!.content).toBe('Literal <%- user.name %> and Traveler');
    expect(ordinaryMessages(compiled).at(-1)!.content).toBe(input);
    expect(compiled.messages.at(-1)!.role).toBe('system');
  });

  it('renders each input reference at the configured position and role', async () => {
    const snapshot = capture();
    promptNode(snapshot.preset.config.nodes, 'main').prompt = '<%- user.input %>';
    const messages = (await compileNarrativeContext(snapshot, model)).messages;
    expect(messages.filter(item => item.content === 'Current input').map(item => item.role)).toEqual(['system', 'user']);
  });

  it('honors generation settings and rejects an output limit larger than model capacity', async () => {
    const snapshot = capture();
    snapshot.preset.config.modelParameters = { temperature: 0.4, thinkingEnabled: true, thinkingLevel: 'high' };
    const compiled = await compileNarrativeContext(snapshot, { contextWindow: 6000, maxTokens: 4096 });
    expect(compiled).toMatchObject({ maxTokens: 4096, inputBudget: 880, modelParameters: { temperature: 0.4, thinkingEnabled: true, thinkingLevel: 'high' } });
    await expect(compileNarrativeContext(snapshot, { contextWindow: 6000, maxTokens: 1000 })).rejects.toThrow('INVALID_MODEL_BUDGET');
    await expect(compileNarrativeContext(snapshot, { contextWindow: 4096, maxTokens: 4096 })).rejects.toThrow('INVALID_MODEL_BUDGET');
  });
});

describe('context selection policies', () => {
  function configure(strategy: 'rolling_summary' | 'sliding_window', budget: number) {
    const preset = services.presets.require('preset', 'narrative');
    preset.config.contextStrategy.strategy = strategy;
    preset.config.contextStrategy.maxContextTokens = budget;
    services.presets.update('preset', { config: preset.config });
  }

  /** Preserve each fixture's history budget while accounting for the actual capability messages. */
  async function captureBudgeted(inputText?: string) {
    const snapshot = capture(inputText);
    const compiled = await compileNarrativeContext(snapshot, model);
    const capabilityTokens = compiled.estimatedInputTokens - estimateInputTokens(ordinaryMessages(compiled));
    snapshot.preset.config.contextStrategy.maxContextTokens += capabilityTokens;
    return snapshot;
  }

  it('slides at complete run boundaries and leaves persisted messages intact', async () => {
    configure('sliding_window', 320);
    seedMessage(services, 'session', { id: 'u0', runId: 'past', type: 'message', role: 'user',
      payload: { message: { role: 'user', content: 'x'.repeat(1200), timestamp: 0 } } });
    seedMessage(services, 'session', { id: 'a0', runId: 'past', type: 'message', role: 'assistant',
      payload: { message: { role: 'assistant', content: 'Small answer', timestamp: 1 } } });
    append('recent', 'assistant', 'Recent');
    const selected = await planContext(await captureBudgeted(), model, services.state);
    expect(selected.summaryDraft).toBeUndefined();
    expect(ordinaryMessages(selected.compiled).map(message => message.content)).toEqual(['继续', withEmptyModelNotes('Recent'), 'Current input']);
    expect(services.sessions.getHistory('session')).toHaveLength(5);
  });

  it('keeps excluded lore inactive after its exclusion keyword slides out', async () => {
    configure('sliding_window', 200);
    const preset = services.presets.require('preset');
    promptNode(preset.config.nodes, 'worldInfo').prompt = "<%- lorebook.entries.find(r => r.id === 'dynamic')?.prompt %>";
    services.presets.update('preset', { config: preset.config });
    services.worlds.update('world', { lorebook: { entries: [{ id: 'dynamic', prompt: 'l'.repeat(1200),
      load: { mode: 'on_mention', keywords: ['Current'], exclude_keywords: ['suppress'] } }] } });
    append('old', 'assistant', 'x'.repeat(1200));
    append('kept', 'assistant', 'suppress ' + 's'.repeat(180));
    const selected = await planContext(await captureBudgeted(), model, services.state);
    expect(ordinaryMessages(selected.compiled).map(message => message.content)).toEqual(['Current input']);
    expect(selected.compiled.activation.lorebook).toEqual([]);
    expect(selected.compiled.estimatedInputTokens).toBeLessThanOrEqual(selected.compiled.inputBudget);
  });

  it('keeps the longest suffix under the hard limit when fixed prompts alone exceed the soft target', async () => {
    configure('sliding_window', 4000);
    append('old', 'assistant', 'x'.repeat(1200));
    append('recent', 'assistant', 'Recent');
    const snapshot = capture();
    promptNode(snapshot.preset.config.nodes, 'main').prompt = 'Fixed ' + 'p'.repeat(3000);
    const full = await compileNarrativeContext(snapshot, model);
    snapshot.preset.config.contextStrategy.maxContextTokens = full.estimatedInputTokens - 1;
    const selected = await planContext(snapshot, model, services.state);
    expect(selected.fixedInputTokens).toBeGreaterThan(selected.compiled.inputBudget * 0.6);
    expect(selected.firstRunId).toBe('run-recent');
    expect(selected.removedRuns).toBe(1);
  });

  it('fails oversized current input rather than truncating it or deleting stored history', async () => {
    configure('sliding_window', 200); append('prior', 'assistant', 'Before');
    const captured = await captureBudgeted('x'.repeat(900));
    await expect(planContext(captured, model, services.state)).rejects.toThrow('CONTEXT_BUDGET_EXCEEDED');
    expect(services.sessions.getHistory('session')).toHaveLength(2);
  });

  it('retains complete two-message rounds and protects the pending user', async () => {
    configure('sliding_window', 200);
    append('question', 'user', 'x'.repeat(1200));
    append('answer', 'assistant', 'short');
    const captured = await captureBudgeted();
    expect(historyBoundaries(captured.historyEntries)).toEqual([0, 2, 3]);
    expect(ordinaryMessages((await planContext(captured, model, services.state)).compiled).map(item => item.content)).toEqual(['Current input']);
  });

  it('protects five historical runs including an initial assistant and user-only/hidden-output runs', async () => {
    configure('rolling_summary', 200);
    append('opening', 'assistant', 'x'.repeat(1200));
    append('user-only', 'user', 'Attempt');
    append('hidden', 'assistant', '');
    append('recent-a', 'assistant', 'Recent A');
    append('recent-b', 'assistant', 'Recent B');
    await expect(planContext(await captureBudgeted(), model, services.state)).rejects.toThrow('SUMMARY_CAPACITY_EXCEEDED');
  });

  it.each(['rolling_summary', 'sliding_window'] as const)('restores the adopted summary before applying %s', async strategy => {
    append('old', 'assistant', 'Already summarized');
    append('recent', 'assistant', 'Retained');
    const summary = seedMessage(services, 'session', { id: 'adopted', runId: 'run-recent', type: 'compaction',
      role: null, payload: { summary: 'Old summary' } });
    const previous = services.sessions.getRun('session', 'run-recent');
    services.sessions.publishContext('session', previous.id, previous.assistantEntryId, summary.id, {
      firstRunId: previous.id, summaryEntryId: summary.id,
    });
    configure(strategy, 4000);
    const snapshot = capture();
    expect(snapshot.summaryEntryId).toBe('adopted');
    expect(snapshot.history.map(item => item.text)).toEqual(['继续', 'Retained']);
    const result = await planContext(snapshot, model, services.state);
    expect(result.summaryEntryId).toBe(strategy === 'rolling_summary' ? 'adopted' : null);
    expect(ordinaryMessages(result.compiled).map(message => message.content)).toEqual([
      ...(strategy === 'rolling_summary' ? ['Old summary'] : []), '继续', withEmptyModelNotes('Retained'), 'Current input',
    ]);
  });

  it('slides a full run when estimated input exactly equals the hard limit', async () => {
    configure('sliding_window', 10000);
    append('old', 'assistant', 'old text');
    const snapshot = capture();
    snapshot.preset.config.contextStrategy.maxContextTokens = (await compileNarrativeContext(snapshot, model)).estimatedInputTokens;
    const result = await planContext(snapshot, model, services.state);
    expect(result.firstRunId).toBe('run-current-user');
    expect(result.compiled.estimatedInputTokens).toBeLessThan(result.compiled.inputBudget);
  });

  it('does not let a stored summary consume the pending user run', async () => {
    append('old', 'assistant', 'Old story');
    await captureBudgeted();
    const entries = services.sessions.getHistory('session');
    seedMessage(services, 'session', {
      id: 'too-wide-summary', type: 'compaction', role: null, runId: 'run-current-user',
      payload: { summary: 'Includes pending user' },
      extData: { summary: { coveredThroughEntryId: 'current-user', sourceHash: sourceHash(entries) } },
    });
    const compiled = (await planContext(captureContext(services, 'session'), model, services.state)).compiled;
    expect(ordinaryMessages(compiled).map(message => message.content)).toEqual([withEmptyModelNotes('Old story'), 'Current input']);
  });

  it('excludes user instruction ranges from summary source but preserves visible story text', () => {
    expect(summaryNarrative('Story\n<sr_instruction>\nhidden instruction\n</sr_instruction>\nContinued', 'user')).not.toContain('hidden instruction');
    expect(summaryNarrative('Story\n<sr_instruction>\nhidden instruction\n</sr_instruction>\nContinued', 'user')).toContain('Continued');
  });
});

describe('model-only notes in context candidates', () => {
  it('renders captured notes only for model history, counts their tokens and leaves activation, summaries and storage clean', async () => {
    seedMessage(services, 'session', {
      id: 'answer', runId: 'past', type: 'message', role: 'assistant',
      payload: { message: { role: 'assistant', content: 'A quiet room.', timestamp: 100 } },
    }, {
      stateUpdate: { status: 'success', updates: [{ status: 'success', path: 'coins', value: 8 }] },
      actionSuggestions: { status: 'success', items: ['note-only-keyword'] },
    });
    services.worlds.update('world', { lorebook: { entries: [
      { id: 'note-trigger', prompt: 'Must stay inactive', load: { mode: 'on_mention', keywords: ['note-only-keyword'] } },
    ] } });
    const snapshot = capture(), compiled = await compileNarrativeContext(snapshot, model);
    expect(compiled.messages.find(message => message.role === 'assistant')?.content).toContain('note-only-keyword');
    expect(snapshot.history.map(message => message.text)).toEqual(['A quiet room.']);
    expect(snapshot.materials.data.lorebook.entries.length).toBe(0);
    expect(compiled.diagnostics.nodes.find(node => node.id === 'context')?.modelNoteEntryIds).toEqual(['answer']);
    expect(JSON.stringify(compiled.diagnostics.nodes)).not.toContain('note-only-keyword');
    expect(JSON.stringify(summaryRequest(model, 'Summarize', '', snapshot.history))).not.toContain('note-only-keyword');
    expect(services.sessions.getEntry('session', 'answer')?.payload.message).toMatchObject({ content: 'A quiet room.' });
    expect(snapshot.state.views.run).toEqual({});
    const clean = await compileNarrativeContext({ ...snapshot, historyEntries: [] }, model);
    expect(compiled.estimatedInputTokens).toBeGreaterThan(clean.estimatedInputTokens);
    expect(compiled.estimatedInputTokens).toBe(estimateInputTokens(compiled.messages));
    const renderedHistory = compiled.messages.find(message => message.role === 'assistant')!.content;
    expect(compiled.context.contextComposition.historyBytes - clean.context.contextComposition.historyBytes)
      .toBe(Buffer.byteLength(renderedHistory, 'utf8') - Buffer.byteLength('A quiet room.', 'utf8'));
  });

  it('includes note text when choosing a sliding-window boundary and never transfers a removed note to another entry', async () => {
    append('old', 'assistant', 'Older body');
    append('recent', 'assistant', 'Recent body');
    const snapshot = capture();
    snapshot.preset.config.contextStrategy.strategy = 'sliding_window';
    snapshot.preset.config.contextStrategy.maxContextTokens = (await compileNarrativeContext(snapshot, model)).estimatedInputTokens + 10;
    expect((await planContext(snapshot, model, services.state)).compiled.messages.some(message => message.content === withEmptyModelNotes('Older body'))).toBe(true);
    snapshot.historyEntries.find(entry => entry.id === 'old')!.capabilities = {
      actionSuggestions: { status: 'success', items: Array.from({ length: 180 }, (_, index) => 'large-note-marker ' + index + ' ' + 'x'.repeat(20)) },
    };
    const selected = (await planContext(snapshot, model, services.state)).compiled;
    expect(selected.messages.some(message => message.content.includes('Older body'))).toBe(false);
    expect(selected.messages.some(message => message.content.includes('large-note-marker'))).toBe(false);
    expect(selected.estimatedInputTokens).toBeLessThanOrEqual(selected.inputBudget);
    expect(snapshot.history.map(message => message.id)).toEqual(['old', 'recent-user', 'recent']);
    expect(services.sessions.getHistory('session').map(entry => entry.id)).toEqual(['old', 'recent-user', 'recent', 'current-user']);
  });
});

describe('compaction stage without persistence', () => {
  async function summarySnapshot() {
    for (let index = 0; index < 8; index++) append('past-' + index, 'assistant', index < 3 ? 'x'.repeat(1200) : 'Recent ' + index);
    const snapshot = capture();
    const compiled = await compileNarrativeContext(snapshot, model);
    const capabilityTokens = compiled.estimatedInputTokens - estimateInputTokens(ordinaryMessages(compiled));
    snapshot.preset.config.contextStrategy.maxContextTokens = 500 + capabilityTokens;
    return snapshot;
  }

  it('returns one successful summary draft without writing entries and keeps summary input free of notes', async () => {
    const snapshot = await summarySnapshot();
    snapshot.historyEntries.find(entry => entry.id === 'past-0')!.capabilities = {
      actionSuggestions: { status: 'success', items: ['old-note-marker'] },
    };
    const summarize = vi.fn(async () => ({ ok: true as const, text: 'summary', metrics: null }));
    const result = await compactHistory(snapshot, model, services.state, summarize, new AbortController().signal);
    expect(summarize).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(summarize.mock.calls[0])).not.toContain('old-note-marker');
    expect(result.summaryDraft).toMatchObject({ text: 'summary', coveredThroughEntryId: 'past-2', metrics: null });
    expect(result.failure).toBeUndefined();
    expect(result.compiled.messages.some(message => message.content === 'summary')).toBe(true);
    expect(services.sessions.getHistory('session')).toHaveLength(16);
    expect(services.sessions.require('session').tipEntryId).toBe('current-user');
  });

  it('retains a successful summary draft when the final request still exceeds capacity', async () => {
    const snapshot = await summarySnapshot();
    const summarize = vi.fn(async () => ({ ok: true as const, text: 's'.repeat(6000), metrics: null }));
    const result = await compactHistory(snapshot, model, services.state, summarize, new AbortController().signal);
    expect(summarize).toHaveBeenCalledTimes(1);
    expect(result.summaryDraft?.text).toHaveLength(6000);
    expect(result.failure).toBe('summary_capacity_exceeded');
    expect(services.sessions.getHistory('session')).toHaveLength(16);
  });

  it('keeps rendered preset nodes even if the source changes while summarizing', async () => {
    const snapshot = await summarySnapshot();
    promptNode(snapshot.preset.config.nodes, 'main').prompt = 'Original prompt';
    const result = await compactHistory(snapshot, model, services.state, async () => {
      promptNode(snapshot.preset.config.nodes, 'main').prompt = '<% throw new Error("rendered twice") %>';
      return { ok: true, text: 'summary', metrics: null };
    }, new AbortController().signal);
    expect(result.compiled.messages[0]?.content).toBe('Original prompt');
    expect(result.summaryDraft?.text).toBe('summary');
  });

  it('returns no draft for failed or cancelled summaries', async () => {
    const snapshot = await summarySnapshot();
    const failed = await compactHistory(snapshot, model, services.state, async () => ({ ok: false }), new AbortController().signal);
    expect(failed.summaryDraft).toBeUndefined();
    expect(failed.failure).toBe('summary_failed');
    const controller = new AbortController();
    await expect(compactHistory(snapshot, model, services.state, async () => {
      controller.abort();
      return { ok: true, text: 'Late summary', metrics: null };
    }, controller.signal)).rejects.toThrow('RUN_STOPPED');
    expect(services.sessions.getHistory('session')).toHaveLength(16);
  });
});

describe('character sprite context', () => {
  function spritesWorld() {
    services.worlds.update('world', { characters: [
      { id: 'traveler', name: 'Traveler', user_selectable: true, prompt: 'Traveler prompt' },
      { id: 'alice', name: 'Alice', prompt: 'Hidden character prompt', load: { mode: 'never' } },
    ], resources: [
          { id: 'default', type: 'sprite', characterId: 'alice', prompt: 'calm sprite description', asset: 'https://example.com/default.png' },
          { id: 'smile', type: 'sprite', characterId: 'alice', prompt: 'smiling sprite description', asset: 'https://example.com/smile.png' },
    ] });
  }

  it('captures the entire directory independently of character load and renders only selection metadata', async () => {
    spritesWorld(); append('prior', 'assistant', 'Earlier scene');
    const snapshot = capture(), compiled = await compileNarrativeContext(snapshot, model);
    expect(compiled.characterSpriteCatalog).toHaveLength(2);
    expect(compiled.characterSpriteCatalog[0]).toMatchObject({ characterId: 'alice', asset: 'https://example.com/default.png' });
    const alice = snapshot.materials.data.characters.find(c => c.id === 'alice')!;
    expect(alice).not.toHaveProperty('sprites');
    expect(snapshot.materials.resources).toEqual([{ id: 'default', type: 'sprite', characterId: 'alice', prompt: 'calm sprite description' }, { id: 'smile', type: 'sprite', characterId: 'alice', prompt: 'smiling sprite description' }]);
    expect(alice).not.toHaveProperty('prompt');
    expect(compiled.messages.at(-1)?.content).toBe('输出完整立绘快照。');
    expect(compiled.messages.find(item => item.role === 'assistant')?.content).toContain('<character_sprite></character_sprite>');
    expect(compiled.estimatedInputTokens).toBe(estimateInputTokens(compiled.messages));
  });

  it.each(['disabled', 'missing', 'no_sprites'] as const)('keeps sprite prompt ordering independent of catalog and history availability when %s', async condition => {
    if (condition !== 'no_sprites') spritesWorld();
    const config = services.presets.require('preset').config;
    if (condition === 'disabled') promptNode(config.nodes, 'characterSprite').enabled = false;
    if (condition === 'missing') config.nodes = config.nodes.filter(node => node.id !== 'characterSprite');
    promptNode(config.nodes, 'main').prompt = 'Sprites=<%- resources.find(s => s.id === "default")?.prompt %>';
    services.presets.update('preset', { config });
    append('prior', 'assistant', 'Earlier scene');
    const snapshot = capture(), compiled = await compileNarrativeContext(snapshot, model);
    expect(compiled.messages[0]?.content).toBe('Sprites=' + (condition === 'no_sprites' ? '' : 'calm sprite description'));
    expect(compiled.messages.some(item => item.content === '输出完整立绘快照。')).toBe(condition === 'no_sprites');
    expect(compiled.messages.find(item => item.role === 'assistant')?.content).not.toContain('<character_sprite>');
    expect(compiled.characterSpriteCatalog).toHaveLength(condition === 'no_sprites' ? 0 : 2);
  });

  it('disables state and actions in both current instructions and historical notes without changing active roots', async () => {
    services.worlds.update('world', { stateDefinition: { run: [{ id: "coins", type: 'number', value: 0, description: 'Coins' }] } });
    const config = services.presets.require('preset').config;
    for (const node of config.nodes) if (node.kind === 'postprocess') node.enabled = false;
    services.presets.update('preset', { config });
    seedMessage(services, 'session', {
      id: 'prior', runId: 'run-prior', type: 'message', role: 'assistant',
      payload: { message: { role: 'assistant', content: 'Earlier scene', timestamp: 100 } },
      state: [{ id: 'coins', value: 5 }],
    });
    const snapshot = capture(), compiled = await compileNarrativeContext(snapshot, model);
    expect(compiled.allowedStateUpdateRoots).toEqual([]);
    expect(compiled.diagnostics.allowedStateUpdateRoots).toEqual([]);
    expect(compiled.messages.find(item => item.role === 'assistant')?.content).toBe('Earlier scene');
    expect(compiled.messages.at(-1)?.content).toBe('Current input');
    expect(compiled.messages.map(item => item.content).join('\n')).not.toMatch(/state_update|action_suggestions|character_sprite/);
    expect(compiled.diagnostics.nodes.filter(node => node.kind === 'postprocess').every(node => !node.included)).toBe(true);
  });

  it('keeps historical state notes available across candidates with declared state', async () => {
    services.worlds.update('world', { stateDefinition: { run: [{ id: "coins", type: 'number', value: 0, description: 'Coins' }] } });
    append('old', 'assistant', 'gate');
    append('recent', 'assistant', 'Recent scene');
    const snapshot = capture();
    const evaluate = compileWithHistory(snapshot, model, services.state);
    expect((await evaluate(snapshot.historyEntries, '')).messages.find(item => item.content.startsWith('Recent scene'))?.content)
      .toContain('<state_update>');
    const trimmed = await evaluate(snapshot.historyEntries.slice(1), '');
    expect(trimmed.allowedStateUpdateRoots).toEqual([]);
    expect(trimmed.messages.find(item => item.content.startsWith('Recent scene'))?.content).toContain('<state_update>');
  });
});
