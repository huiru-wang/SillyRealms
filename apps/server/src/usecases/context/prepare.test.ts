import { MODEL_STATE_PROMPT } from '../../modules/state/service.js';
import * as activation from './stages/activation/index.js';
import * as render from './stages/render/index.js';
import * as assembly from './stages/assemble/index.js';
import { sourceHash } from './stages/compact/saved-summary.js';
import { prepareReplyAssistContext } from './prepare-reply-assist.js';
import { seedMessage } from '../../testing/run-fixtures.js';
import { promptNode, worldPublication } from '../../testing/fixtures.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openDatabase } from '../../infrastructure/database/connection.js';
import type { ModelInfo } from '../../infrastructure/model/client.js';
import type { RequestMetrics } from '../../modules/sessions/service.js';
import { createServices, type Services } from '../../services.js';
import { memoryCredentials } from '../../testing/credentials.js';
import { narrativePreset } from '../../testing/fixtures.js';
import { prepareContext, type ContextDependencies, type ContextProgress, type PrepareContextInput } from './index.js';

const model: ModelInfo = {
  providerId: 'provider', modelId: 'model', name: 'Model', contextWindow: 64000, maxTokens: 8192,
  api: 'test', input: ['text'], reasoning: false, thinkingLevels: ['off'], thinkingLevelMap: null,
  promptCache: null, supportsMidConversationSystemMessages: true,
};
const metrics: RequestMetrics = { requests: [{
  requestId: 'summary-request', provider: 'provider', modelId: 'model',
  usage: { inputTokens: 20, outputTokens: 5, totalTokens: 25, cacheReadTokens: 0, cacheWriteTokens: 0 },
}] };
let db: DatabaseSync, dataRoot: string, services: Services, dependencies: ContextDependencies;
let summarize: ReturnType<typeof vi.fn<ContextDependencies['summarize']>>;

beforeEach(() => {
  db = openDatabase(':memory:'); dataRoot = mkdtempSync(join(tmpdir(), 'sr-context-api-'));
  services = createServices(db, dataRoot, memoryCredentials());
  const preset = narrativePreset();
  promptNode(preset.config.nodes, 'characterInfo').prompt = '<%- characters.find(r => r.id === "traveler").prompt %>';
  services.presets.create({ ...preset, id: 'preset' });
  services.models.create({ id: 'model', name: 'Model', providerId: 'provider', modelId: 'model', credentialRef: 'original-reference' });
  services.worlds.create({
    id: 'world', name: 'World', specVersion: '0.5', publication: worldPublication(),
    characters: [{ id: 'traveler', name: 'Traveler', user_selectable: true, prompt: 'Original persona' }],
    openings: [{ id: 'start', name: 'Start', content: 'Opening' }],
  });
  services.sessions.create({ id: 'session', worldId: 'world', runtimeConfig: { narrativePresetId: 'preset', apiModelConfigId: 'model' }, userCharacterId: 'traveler' });
  summarize = vi.fn<ContextDependencies['summarize']>(async request => {
    request.onStarted();
    return { ok: true, text: 'Short summary', metrics };
  });
  dependencies = { ...services, modelClient: { resolve: vi.fn(() => model), assertMessageOrder: vi.fn() }, summarize };
});
afterEach(() => {
  vi.restoreAllMocks(); db.close(); rmSync(dataRoot, { recursive: true, force: true });
});
function appendHistory(id: string, content: string) {
  return seedMessage(services, 'session', {
    id, runId: id + '-run', type: 'message', role: 'assistant',
    payload: { message: { role: 'assistant', content, timestamp: 1 } },
  });
}
function input(onProgress?: (progress: ContextProgress) => void): PrepareContextInput {
  seedMessage(services, 'session', {
    id: 'current', runId: 'current-run', type: 'message', role: 'user',
    payload: { message: { role: 'user', content: 'Current input', timestamp: 2 } },
  });
  return { sessionId: 'session', signal: new AbortController().signal,
    ...(onProgress ? { onProgress } : {}),
  };
}
function seedCompaction() {
  const preset = services.presets.require('preset', 'narrative');
  preset.config.contextStrategy.maxContextTokens = 1500;
  services.presets.update('preset', { config: preset.config });
  for (let index = 0; index < 8; index++) {
    appendHistory('old-' + index, index < 3 ? 'Old story ' + 'x'.repeat(7000) : 'Recent ' + index);
  }
}

describe('public context preparation', () => {
  it.each([['en', 'English'], ['ja', '日本語']] as const)('captures %s before waiting and retains it through summary and candidate rebuilds', async (locale, language) => {
    seedCompaction();
    const preset = services.presets.require('preset');
    promptNode(preset.config.nodes, 'main').prompt = 'Reply in <%- system.language %>.';
    services.presets.update('preset', { config: preset.config });
    services.settings.ensure({ locale, defaultPresetId: null, defaultApiModelConfigId: null });

    const request = input();
    const pending = prepareContext(dependencies, request);
    services.settings.update({ locale: 'zh-CN' });
    const prepared = await pending;
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) throw new Error(prepared.failure.code);
    expect(summarize).toHaveBeenCalledOnce();
    expect(prepared.request.messages[0]?.content).toBe('Reply in ' + language + '.');
    expect(prepared.request.messages.map(message => message.content).join('\n')).not.toContain('<%- system.language %>');

    const next = await prepareContext(dependencies, request);
    expect(next.ok).toBe(true);
    if (!next.ok) throw new Error(next.failure.code);
    expect(next.request.messages[0]?.content).toBe('Reply in 简体中文.');
    expect(summarize).toHaveBeenCalledOnce();
  });

  it('sends the saved summary before retained turns and the unsent draft in the standard preset', async () => {
    services.presets.ensureBuiltins();
    const presetId = services.presets.defaultReplyAssistId!;
    services.presets.update(presetId, { apiModelConfigId: 'model' });
    const add = (runId: string, role: 'assistant' | 'user', content: string) =>
      seedMessage(services, 'session', { type: 'message', runId, role, payload: { message: { role, content, timestamp: 1 } } });
    const opening = add('opening', 'assistant', 'Covered opening');
    const covered = services.sessions.getHistory('session');
    add('turn', 'user', 'A retained question');
    add('turn', 'assistant', 'A retained answer');
    seedMessage(services, 'session', { type: 'compaction', role: null, runId: 'turn', payload: { summary: 'Earlier events' },
      extData: { summary: { coveredThroughEntryId: opening.id, sourceHash: sourceHash(covered) } } });
    const { messages } = (await prepareReplyAssistContext({ ...services, modelClient: dependencies.modelClient }, {
      sessionId: 'session', presetId, draftText: 'An unsent draft', signal: new AbortController().signal,
    }));
    expect(messages.slice(-4)).toMatchObject([
      { role: 'system', content: 'Earlier events' },
      { role: 'user', content: 'A retained question' },
      { role: 'assistant', content: 'A retained answer' },
      { role: 'user', content: expect.stringContaining('An unsent draft') },
    ]);
    expect(messages.filter(item => item.content.includes('Earlier events'))).toHaveLength(1);
    expect(messages.some(item => item.content.includes('Covered opening'))).toBe(false);
  });
  it('renders author conditions from one captured state and switches on the next preparation only', async () => {
    const content = "<% if (state.run.find(r => r.id === 'affinity').value >= 60) { %>Trusted <%- user.name %>/<%- state.run.find(r => r.id === \"affinity\").value %><% } else { %>Guarded <%- user.name %>/<%- state.run.find(r => r.id === \"affinity\").value %><% } %>";
    services.worlds.update('world', {
      characters: [{ id: 'traveler', name: 'Traveler', user_selectable: true, prompt: content }],
      stateDefinition: { run: [{ id: "affinity", type: 'number', value: 0, description: 'Affinity', min: 0, max: 100 }] },
    });
    const history = '<% if (false) { %>historical literal<% } %>';
    appendHistory('old', history);
    const request = input();
    services.sessions.setRunState('session', 'current-run', [{ id: 'affinity', value: 70 }]);
    const pending = prepareContext(dependencies, request);
    services.sessions.setRunState('session', 'current-run', [{ id: 'affinity', value: 40 }]);

    const first = await pending;
    expect(first.ok).toBe(true);
    if (!first.ok) throw new Error(first.failure.code);
    const contents = first.request.messages.map(message => message.content);
    expect(contents).toContain('Trusted Traveler/70');
    expect(contents.join('\n')).toContain(history);
    expect(contents.join('\n')).not.toContain('Guarded Traveler/40');

    const second = await prepareContext(dependencies, request);
    expect(second.ok).toBe(true);
    if (!second.ok) throw new Error(second.failure.code);
    expect(second.request.messages.map(message => message.content)).toContain('Guarded Traveler/40');
    expect(services.worlds.require('world').characters[0]).toMatchObject({ prompt: content });
    expect(summarize).not.toHaveBeenCalled();
  });

  it('retains author condition source diagnostics and does not prepare a model request after a failure', async () => {
    const content = "Role\n<% if (state.run.find(r => r.id === 'missing').value > 0) { %>yes<% } else { %>wrong fallback<% } %>";
    services.worlds.update('world', {
      characters: [{ id: 'traveler', name: 'Traveler', user_selectable: true, prompt: content }],
    });
    const prepared = await prepareContext(dependencies, input());
    expect(prepared).toMatchObject({ ok: false, parentEntryId: 'current', failure: { code: 'INVALID_NARRATIVE_TEMPLATE' } });
    if (prepared.ok) throw new Error('Expected author template failure');
    expect(prepared.failure.detail).toContain('characters[0].prompt (id: "traveler")');
    expect(prepared.failure.detail).toMatch(/line 2|第 2 行/);
    expect(prepared.failure.detail).not.toContain('wrong fallback');
    expect(dependencies.modelClient.resolve).toHaveBeenCalledExactlyOnceWith('provider', 'model');
    expect(summarize).not.toHaveBeenCalled();
    expect(services.sessions.getHistory('session')).toHaveLength(1);
    expect(services.worlds.require('world').characters[0]).toMatchObject({ prompt: content });
  });

  it.each([
    ['characters.find(r => r.id === "traveler").prompt', 'characterInfo', 'characters[0].prompt'],
    ['characters.find(r => r.id === "alice").prompt', 'characterInfo', 'characters[1].prompt'],
    ['lorebook.entries.map(e => e.prompt)', 'worldInfo', 'lorebook.entries[0].prompt'],
  ] as const)('evaluates %s only when an enabled preset node actually references it', async (variable, builtinId, path) => {
    const source = "Role\n<% if (state.run.find(r => r.id === 'missing').value > 0) { %>unreachable facts<% } %>";
    services.worlds.update('world', {
      characters: [
        { id: 'traveler', name: 'Traveler', user_selectable: true, prompt: variable === 'characters.find(r => r.id === "traveler").prompt' ? source : 'Traveler facts' },
        { id: 'alice', name: 'Alice', prompt: variable === 'characters.find(r => r.id === "alice").prompt' ? source : 'Alice facts' },
      ],
      lorebook: { entries: [{ id: 'facts', prompt: variable === 'lorebook.entries.map(e => e.prompt)' ? source : 'World facts' }] },
    });
    const preset = services.presets.require('preset');
    // Narrative system nodes stay enabled; removing their variable reference is supported.
    promptNode(preset.config.nodes, builtinId).prompt = 'No author material in this node.';
    preset.config.nodes.push({ id: 'optionalAuthorMaterial', name: 'Optional author material',
      kind: 'custom', role: 'system', enabled: false, prompt: 'Custom <%- ' + variable + ' %>' });
    services.presets.update('preset', { config: preset.config });
    const request = input();

    const unused = await prepareContext(dependencies, request);
    expect(unused.ok).toBe(true);
    if (!unused.ok) throw new Error(unused.failure.code);
    expect(unused.request.messages.map(message => message.content).join('\n')).not.toContain('unreachable facts');

    promptNode(preset.config.nodes, 'optionalAuthorMaterial').enabled = true;
    services.presets.update('preset', { config: preset.config });
    const consumed = await prepareContext(dependencies, request);
    expect(consumed).toMatchObject({ ok: false, parentEntryId: 'current', failure: { code: 'INVALID_NARRATIVE_TEMPLATE' } });
    if (consumed.ok) throw new Error('Expected the custom node to evaluate its author material');
    expect(consumed.failure.detail).toContain(path);
    expect(consumed.failure.detail).toMatch(/line 2|第 2 行/);
    expect(summarize).not.toHaveBeenCalled();
    expect(services.sessions.getHistory('session')).toHaveLength(1);
  });

  it('builds an empty session without saving a user or inventing an input turn', async () => {
    const preset = services.presets.require('preset');
    promptNode(preset.config.nodes, 'userInput').prompt = 'User says: <%- user.input %>';
    services.presets.update('preset', { config: preset.config });
    const prepared = await prepareContext(dependencies, { sessionId: 'session', signal: new AbortController().signal });
    expect(prepared).toMatchObject({ ok: true, parentEntryId: null });
    if (!prepared.ok) throw new Error(prepared.failure.code);
    expect(prepared.request.messages.filter(message => message.role === 'user')).toEqual([]);
    expect(prepared.diagnostics.nodes.find(node => node.id === 'userInput')).toMatchObject({ included: false });
    expect(services.sessions.getHistory('session')).toEqual([]);
    expect(summarize).not.toHaveBeenCalled();
  });

  it.each(['Answer', ''])('keeps an answered user before the latest assistant (%j) without replaying the input node', async content => {
    input();
    seedMessage(services, 'session', {
      id: 'answer', runId: 'current-run', type: 'message', role: 'assistant',
      payload: { message: { role: 'assistant', content, reasoning_content: 'Hidden reasoning', timestamp: 3 } },
    });
    const preset = services.presets.require('preset');
    promptNode(preset.config.nodes, 'userInput').prompt = 'User says: <%- user.input %>';
    services.presets.update('preset', { config: preset.config });
    const prepared = await prepareContext(dependencies, { sessionId: 'session', signal: new AbortController().signal });
    expect(prepared).toMatchObject({ ok: true, parentEntryId: 'answer' });
    if (!prepared.ok) throw new Error(prepared.failure.code);
    expect(prepared.request.messages.filter(message => message.role !== 'system').map(message => [message.role, message.content]))
      .toEqual([['user', 'Current input'], ...(content ? [['assistant', content]] : [])]);
    expect(prepared.diagnostics.nodes.find(node => node.id === 'userInput')).toMatchObject({ included: false });
    expect(services.sessions.getHistory('session')).toHaveLength(2);
  });

  it('reads effective state at the actual tip, including a user state followed by compaction', async () => {
    const request = input();
    services.sessions.setRunState('session', 'current-run', [{ id: 'coins', value: 12 }]);
    seedMessage(services, 'session', {
      id: 'trailing-summary', runId: 'current-run', type: 'compaction', role: null,
      payload: { summary: 'Unverified summary must not hide history' },
    });
    const views = vi.spyOn(services.state, 'getViews');
    const prepared = await prepareContext(dependencies, request);
    expect(prepared).toMatchObject({ ok: true, parentEntryId: 'trailing-summary' });
    expect(views).toHaveBeenCalledWith({ sessionId: 'session', worldId: 'world' });
    expect(views.mock.results[0]!.value.run).toEqual({ coins: 12 });
    if (!prepared.ok) throw new Error(prepared.failure.code);
    expect(prepared.request.messages.filter(message => message.role === 'user').map(message => message.content))
      .toEqual(['Current input']);
    expect(prepared.request.messages.some(message => message.content.includes('Unverified summary'))).toBe(false);
  });

  it('captures sources synchronously before the first await and keeps that frozen view', async () => {
    appendHistory('old', 'Original history');
    const request = input();
    const world = services.worlds.require('world'), preset = services.presets.require('preset');
    const configuredModel = services.models.require('model');
    const readWorld = vi.spyOn(services.worlds, 'require').mockReturnValue(world);
    vi.spyOn(services.presets, 'require').mockReturnValue(preset);
    vi.spyOn(services.models, 'require').mockReturnValue(configuredModel);

    const pending = prepareContext(dependencies, request);
    expect(readWorld).toHaveBeenCalledWith('world');
    expect(dependencies.modelClient.resolve).not.toHaveBeenCalled();
    world.characters = [{ id: 'traveler', name: 'Traveler', user_selectable: true, prompt: 'Changed persona' }];
    preset.config.modelParameters.temperature = 0.2;
    configuredModel.providerId = 'changed-provider';
    configuredModel.credentialRef = 'changed-reference';
    db.prepare('UPDATE entries SET payload=? WHERE id=?').run(JSON.stringify({ message: { role: 'assistant', content: 'Changed history', timestamp: 1 } }), 'old');

    const prepared = await pending;
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) throw new Error(prepared.failure.code);
    const contents = prepared.request.messages.map(message => message.content).join('\n');
    expect(contents).toContain('Original history');
    expect(contents).toContain('Original persona');
    expect(contents).not.toMatch(/Changed history|Changed persona/);
    expect(prepared.request).toMatchObject({ credentialRef: 'original-reference', modelParameters: { temperature: 1 } });
    expect(dependencies.modelClient.resolve).toHaveBeenCalledWith('provider', 'model');
    expect(prepared.parentEntryId).toBe('current');
    expect(prepared.summary).toBeUndefined();
    expect(summarize).not.toHaveBeenCalled();
  });

  it('returns the committed summary receipt even when its final context remains over capacity', async () => {
    seedCompaction();
    summarize.mockImplementationOnce(async request => {
      request.onStarted();
      return { ok: true, text: 's'.repeat(9000), metrics };
    });
    const prepared = await prepareContext(dependencies, input());
    expect(prepared).toMatchObject({ ok: false, failure: { code: 'SUMMARY_CAPACITY_EXCEEDED' },
      summary: { entryId: expect.any(String), metrics } });
    const summaries = services.sessions.getHistory('session').filter(entry => entry.type === 'compaction');
    expect(summaries).toHaveLength(1);
    expect(summaries[0]).toMatchObject({
      parentId: 'current', runId: 'current-run', status: null,
      payload: { summary: 's'.repeat(9000) },
      extData: { summary: { coveredThroughEntryId: 'old-2', sourceHash: expect.any(String) } },
    });
    expect(prepared.parentEntryId).toBe(summaries[0]!.id);
    expect(prepared.summary?.entryId).toBe(summaries[0]!.id);
    expect(services.sessions.require('session').tipEntryId).toBe(summaries[0]!.id);
    expect(summarize).toHaveBeenCalledOnce();
  });

  it('isolates throwing progress observers and reports only the saved summary receipt', async () => {
    seedCompaction();
    const progress: ContextProgress[] = [];
    let savedWhenNotified = false;
    const prepared = await prepareContext(dependencies, input(event => {
      progress.push(event);
      if (event.type === 'summary_saved') {
        savedWhenNotified = services.sessions.getEntry('session', event.entryId)?.payload.summary === 'Short summary';
      }
      throw new Error('progress listener failed');
    }));
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) throw new Error(prepared.failure.code);
    expect(progress).toEqual([
      { type: 'summary_started' },
      { type: 'summary_saved', entryId: prepared.summary!.entryId },
    ]);
    expect(savedWhenNotified).toBe(true);
    expect(prepared.summary).toEqual({ entryId: prepared.parentEntryId, metrics });
    expect(services.sessions.getEntry('session', prepared.summary!.entryId)).toMatchObject({
      type: 'compaction', parentId: 'current', status: null, payload: { summary: 'Short summary' },
    });
    expect(prepared.request.messages.some(message => message.content === 'Short summary')).toBe(true);
    expect(summarize).toHaveBeenCalledOnce();
  });

  it('keeps pre-compaction activation and final message diagnostics and keeps them outside the model request', async () => {
    seedCompaction();
    services.worlds.update('world', { lorebook: { entries: [
      { id: 'summary-topic', prompt: 'Selected by summary', load: { mode: 'on_mention', keywords: ['Short'] } },
      { id: 'old-topic', title: 'Old topic', prompt: 'PRIVATE_LORE_CONTENT', load: { mode: 'on_mention', keywords: ['Old story'] } },
    ] } });
    const select = vi.spyOn(activation, 'selectContextMaterials');
    const renderNodes = vi.spyOn(render, 'renderContext');
    const prepared = await prepareContext(dependencies, input());
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) throw new Error(prepared.failure.code);
    expect(summarize).toHaveBeenCalledOnce();
    expect(select).toHaveBeenCalledOnce();
    expect(renderNodes).toHaveBeenCalledOnce();
    expect(prepared.diagnostics.compaction).toMatchObject({
      removedRuns: 3, firstRunId: 'old-3-run', previousSummaryEntryId: null, adoptedSummaryEntryId: prepared.summary?.entryId,
    });
    expect(prepared.activation).toEqual({ lorebook: ['old-topic'], characters: ['traveler'] });
    expect(prepared.request).not.toHaveProperty('activation');
    expect(prepared.diagnostics.lore).toMatchObject([
      { id: 'summary-topic', matched: false, reason: 'keyword_unmatched' },
      { id: 'old-topic', name: 'Old topic', matched: true, reason: 'matched',
        keywordMatch: { matchedKeywords: ['Old story'], excludedKeywords: [], result: true } },
    ]);
    expect(prepared.diagnostics.messageCount).toBe(prepared.request.messages.length);
    expect(prepared.diagnostics.estimatedInputTokens).toBe(prepared.request.estimatedInputTokens);
    expect(prepared.request).not.toHaveProperty('diagnostics');
    expect(JSON.stringify(prepared.diagnostics)).not.toMatch(/PRIVATE_LORE_CONTENT|Original persona|Current input|Short summary/);
  });

  it('preserves a completed summary as a receipt when final assembly fails', async () => {
    seedCompaction();
    vi.spyOn(assembly, 'assembleContext').mockImplementationOnce(() => { throw new Error('assembly failed'); });
    const result = await prepareContext(dependencies, input());
    expect(result).toMatchObject({ ok: false, failure: { code: 'INTERNAL_ERROR' }, summary: { metrics } });
    expect(services.sessions.getContextHistory('session', result.parentEntryId!).summary).toBeNull();
    expect(services.sessions.getEntry('session', result.parentEntryId!)?.payload.summary).toBe('Short summary');
  });

  it('reuses a trailing committed summary on repeated builds without another user or summary write', async () => {
    seedCompaction();
    const request = input();
    const first = await prepareContext(dependencies, request);
    expect(first.ok).toBe(true);
    expect(first.summary).toBeDefined();
    const entries = services.sessions.getHistory('session');
    const second = await prepareContext(dependencies, request);
    expect(second).toMatchObject({ ok: true, parentEntryId: first.parentEntryId });
    expect(second.summary).toBeUndefined();
    if (!second.ok) throw new Error(second.failure.code);
    const text = second.request.messages.map(message => message.content).join('\n');
    expect(text.match(/Current input/g)).toHaveLength(1);
    expect(text.match(/Short summary/g)).toHaveLength(1);
    expect(text).not.toContain('Old story');
    expect(summarize).toHaveBeenCalledOnce();
    expect(services.sessions.getHistory('session')).toEqual(entries);
  });

  it('appends optimization summaries to the actual tip and derives their run from stored history', async () => {
    seedCompaction();
    const prepared = await prepareContext(dependencies, { sessionId: 'session', signal: new AbortController().signal });
    expect(prepared.ok).toBe(true);
    expect(prepared.summary).toBeDefined();
    expect(services.sessions.getEntry('session', prepared.summary!.entryId)).toMatchObject({
      parentId: 'old-7', runId: 'old-7-run', type: 'compaction',
    });
    if (!prepared.ok) throw new Error(prepared.failure.code);
    expect(prepared.request.messages.filter(message => message.role === 'user').map(message => message.content)).toEqual(Array(5).fill('继续'));
    expect(prepared.request.messages.filter(message => message.role === 'assistant').map(message => message.content))
      .toEqual(['Recent 3', 'Recent 4', 'Recent 5', 'Recent 6', 'Recent 7']);
  });

  it('saves a new summary after an existing trailing compaction instead of trying to append to the user', async () => {
    seedCompaction();
    const request = input();
    seedMessage(services, 'session', {
      id: 'unverified-summary', runId: 'current-run', type: 'compaction', role: null, payload: { summary: 'Unverified' },
    });
    const prepared = await prepareContext(dependencies, request);
    expect(prepared.ok).toBe(true);
    expect(prepared.summary).toBeDefined();
    expect(services.sessions.getEntry('session', prepared.summary!.entryId)).toMatchObject({
      parentId: 'unverified-summary', runId: 'current-run', type: 'compaction',
    });
  });

  it.each(['tip', 'body'])('rejects a stale summary when the %s changes during the model await', async change => {
    seedCompaction();
    const request = input();
    summarize.mockImplementationOnce(async () => {
      if (change === 'tip') appendHistory('new-tail', 'New tail');
      else db.prepare('UPDATE entries SET payload=? WHERE id=?').run(JSON.stringify({ message: { role: 'assistant', content: 'Edited during summary', timestamp: 1 } }), 'old-0');
      return { ok: true, text: 'Obsolete summary', metrics };
    });
    const prepared = await prepareContext(dependencies, request);
    expect(prepared).toMatchObject({ ok: false, failure: { code: 'TIP_CONFLICT' } });
    expect(prepared.summary).toBeUndefined();
    expect(services.sessions.getHistory('session').filter(entry => entry.type === 'compaction')).toEqual([]);
    expect(services.sessions.require('session').tipEntryId).toBe(change === 'tip' ? 'new-tail' : 'current');
  });
});

describe('native state protocol placement', () => {
  beforeEach(() => {
    services.worlds.update('world', { stateDefinition: {
      run: ['present', 'missing'].map(id => ({ id, type: 'json', description: id, value: null })),
      session: [{ id: 'local', type: 'number', value: 2, description: 'local' }],
    } });
  });

  it('appends after hook edits to the current input, before budgeting, even with a later custom node', async () => {
    const preset = services.presets.require('preset', 'narrative');
    promptNode(preset.config.nodes, 'worldState').prompt = '';
    preset.config.nodes.push({ id: 'tail', kind: 'custom', name: 'Tail', role: 'system', enabled: true, prompt: 'Tail' });
    services.presets.update('preset', { config: preset.config });
    const pending = input();
    const hooks: Pick<ContextDependencies, 'afterRender'> = { afterRender: async nodes => {
      const row = nodes.get('userInput')!.messages[0]!;
      row.message.content += ' + plugin';
    } };
    async function prepare() {
      return prepareContext({ ...dependencies, ...hooks }, pending);
    }
    const without = await prepare();
    if (!without.ok) throw new Error(without.failure.code);
    expect(without.writableRunRoots).toEqual([]);
    services.sessions.setRunState('session', 'current-run', [{ id: 'present', value: null }]);
    const withState = await prepare();
    if (!withState.ok) throw new Error(withState.failure.code);
    expect(withState.writableRunRoots).toEqual(['present']);
    expect(withState.request.messages.slice(-2)).toMatchObject([
      { role: 'user', content: 'Current input + plugin\n\n' + MODEL_STATE_PROMPT }, { role: 'system', content: 'Tail' },
    ]);
    expect(withState.diagnostics.estimatedInputTokens).toBeGreaterThan(without.diagnostics.estimatedInputTokens);
    preset.config.contextStrategy.strategy = 'sliding_window';
    preset.config.contextStrategy.maxContextTokens = withState.diagnostics.estimatedInputTokens;
    services.presets.update('preset', { config: preset.config });
    expect(await prepare()).toMatchObject({ ok: false, failure: { code: 'CONTEXT_BUDGET_EXCEEDED' } });
    services.sessions.setRunState('session', 'current-run', []);
    expect((await prepare()).ok).toBe(true);
  });

  it('skips empty rendered input and assistant tails even when a run root has a value', async () => {
    const preset = services.presets.require('preset', 'narrative');
    promptNode(preset.config.nodes, 'userInput').prompt = '';
    services.presets.update('preset', { config: preset.config });
    const pending = input();
    services.sessions.setRunState('session', 'current-run', [{ id: 'present', value: null }]);
    expect(await prepareContext(dependencies, pending)).toMatchObject({ ok: true, writableRunRoots: [] });
    promptNode(preset.config.nodes, 'userInput').prompt = '<%- user.input %>';
    services.presets.update('preset', { config: preset.config });
    appendHistory('assistant-tail', 'Story');
    const next = await prepareContext(dependencies, pending);
    if (!next.ok) throw new Error(next.failure.code);
    expect(next.writableRunRoots).toEqual([]);
    expect(next.request.messages.some(m => m.content.includes(MODEL_STATE_PROMPT))).toBe(false);
  });
});
