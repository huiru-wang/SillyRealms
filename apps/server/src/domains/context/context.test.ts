import { createModels, fauxProvider, fauxToolCall, fauxAssistantMessage } from '@earendil-works/pi-ai';
import { createAgent, emptyUsage, execute, type ExecutionStats } from '../agent/index.js';
import { seedMessage } from '../../testing/run-fixtures.js';
import { instruction, worldPublication } from '../../testing/fixtures.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../../infrastructure/database/connection.js';
import { createServices, type Services } from '../../app/services.js';
import { narrativeAgent } from '../../testing/fixtures.js';
import { createTurnService } from '../../app/turn.js';
import { createMaterialReader } from '../worlds/index.js';

let db: DatabaseSync, services: Services, dataRoot: string;
beforeEach(() => {
  db = openDatabase(':memory:');
  dataRoot = mkdtempSync(join(tmpdir(), 'sr-narrative-context-'));
  services = createServices(db, dataRoot);
  services.models.create({
    id: 'model',
    name: 'Model',
    providerId: 'provider',
    modelId: 'model',
    credentialRef: 'ref',
  });
  services.agents.register({ ...narrativeAgent(), id: 'agent' });
  services.worlds.create({
    id: 'world',
    specVersion: '0.8',
    publication: worldPublication(),
    name: 'World',
    characters: [{ id: 'traveler', name: 'Traveler', user_selectable: true, prompt: 'Traveler prompt' }],
    openings: [{ id: 'start', name: 'Start', content: 'Opening stays unused' }],
    state: { day: 2 },
  });
  services.sessions.create({
    id: 'session',
    worldId: 'world',
    runtimeConfig: { agentId: 'agent', apiModelConfigId: 'model' },
    userCharacterId: 'traveler',
    state: { reputation: 3 },
  });
});
afterEach(() => {
  db.close();
  rmSync(dataRoot, { recursive: true, force: true });
});

function append(id: string, role: 'user' | 'assistant', content: string) {
  return seedMessage(
    services,
    'session',
    {
      id,
      runId:
        role === 'assistant' &&
        services.threads.getHistory({ sessionId: 'session', threadId: 'main' }).at(-1)?.role === 'user'
          ? services.threads.getHistory({ sessionId: 'session', threadId: 'main' }).at(-1)!.runId
          : 'run-' + id,
      type: 'message',
      role,
      payload: { message: { role, content, timestamp: 100 } },
    },
    db,
  );
}

function template(content: string) {
  const definition = narrativeAgent();
  instruction(definition.instructions, 'main').content = content;
  return definition;
}
function invocation() {
  const session = services.sessions.configuration('session');
  const models = createModels(),
    provider = fauxProvider();
  models.setProvider(provider.provider);
  const agent = createAgent(models, provider.getModel(), async () => 'test');
  const stats: ExecutionStats = { usage: emptyUsage() };
  const signal = new AbortController().signal;
  const context = createTurnService(services);
  const build = { agent, stats, signal };
  const turn = (
    definition = narrativeAgent(),
    input = '继续',
    throughEntryId = services.sessions.require('session').tipEntryId,
  ) => context.prepareTurn({ definition, input, session, signal, throughEntryId, threadId: 'main' });
  const prepare = async (...args: Parameters<typeof turn>) => (await turn(...args)).prepared;
  return { session, provider, agent, context, build, prepare, turn };
}

describe('structured context', () => {
  it('renders independent instructions before immutable history and exactly one literal current input', async () => {
    append('u', 'user', '继续');
    append('a', 'assistant', '掌柜点头。');
    const { context, prepare, build } = invocation();
    const definition = template('<%- typeof user.input %> / <%- typeof input %>');
    definition.instructions.push({ id: 'second', content: 'Before' });
    const prepared = await prepare(definition);
    append('later', 'user', 'stale');
    const result = await context.buildMessages(prepared, build);
    expect(result.messages).toMatchObject([
      { role: 'system', content: 'undefined / undefined' },
      { role: 'system', content: 'Before' },
      { role: 'user', content: '继续' },
      { role: 'assistant', content: [{ type: 'text', text: '掌柜点头。' }] },
      { role: 'user', content: '继续' },
    ]);
    expect(JSON.stringify(result.checkpoint())).not.toMatch(/继续|掌柜|Before/);
    expect(services.sessions.require('session').tipEntryId).toBe('later');
  });

  it.each([
    ['en', 'English'],
    ['ja', '日本語'],
  ] as const)('freezes %s and renders only author EJS', async (locale, language) => {
    services.settings.ensure({ locale, defaultApiModelConfigId: null });
    const { context, prepare, build } = invocation();
    const text = '<%- user.name %>';
    const prepared = await prepare(template('<%- system.language %> <%- user.name %>'), text);
    services.settings.update({ locale: 'zh-CN' });
    const { messages } = await context.buildMessages(prepared, build);
    expect(messages).toMatchObject([{ content: language + ' Traveler' }, { content: text }]);
    expect(services.sessions.require('session').tipEntryId).toBeNull();
  });

  it('builds from an alternate registered definition without changing the active preset', async () => {
    append('u', 'user', 'question');
    append('a', 'assistant', 'answer');
    const { context, prepare, build } = invocation();
    services.agents.register({ ...template('Alternate <%- user.name %>'), id: 'alternate' });
    const { messages } = await context.buildMessages(await prepare(services.agents.require('alternate'), 'New'), build);
    expect(messages).toMatchObject([
      { content: 'Alternate Traveler' },
      { content: 'question' },
      { content: [{ text: 'answer' }] },
      { content: 'New' },
    ]);
    expect(services.sessions.require('session').runtimeConfig.agentId).toBe('agent');
  });

  it('uses independent recent keyword matching and places dynamic material before current input', async () => {
    services.worlds.update('world', {
      lorebook: {
        entries: [{ id: 'port', title: '港口', prompt: '渔船🙂', load: { mode: 'on_mention', keywords: ['码头'] } }],
      },
    });
    append('past', 'assistant', '码头');
    const { context, prepare, build } = invocation();
    const prepared = await prepare();
    const result = await context.buildMessages(prepared, build);
    expect(prepared.loadedMaterials.map((item) => item.id)).toEqual(['port']);
    expect(result.messages).toMatchObject([
      { role: 'assistant' },
      { content: expect.stringContaining('渔船🙂') },
      { content: '继续' },
    ]);
    expect(result.composition().systemBytes).toBeGreaterThan(Buffer.byteLength('渔船🙂'));
  });

  it('skips all history reads without a binding and still loads current world materials and tools', async () => {
    const prompt = '<%- characters[0].name %> / <%- typeof user.input %> / <%- yaml(resources).trim() %>';
    services.worlds.update('world', {
      lorebook: {
        entries: [
          { id: 'matched', title: 'Matched', load: { mode: 'on_mention', keywords: ['Traveler'] }, prompt },
          { id: 'lookup', title: 'Lookup', load: { mode: 'on_demand', description: 'Read me' }, prompt },
        ],
      },
    });
    const { context, session, build } = invocation();
    const history = vi.spyOn(services.threads, 'getContextHistory');
    const { prepared } = await context.prepareTurn({
      definition: narrativeAgent(),
      input: 'Traveler',
      session,
      signal: build.signal,
    });
    const { messages } = await context.buildMessages(prepared, build);
    expect(messages).toHaveLength(2);
    expect(prepared.loadedMaterials[0]?.text).toContain('Traveler / undefined / []');
    const reader = createMaterialReader({ world: services.worlds.require('world') }, prepared.environment);
    expect((await reader.read(['lookup']))[0]?.material?.text).toContain('Traveler / undefined / []');
    expect(prepared.toolDeclarations.map((tool) => tool.name)).toEqual(['read_materials']);
    expect(history).not.toHaveBeenCalled();
  });

  it('isolates local declarations, preserves order in partial preview and resolves providers once', async () => {
    const { context, prepare, build } = invocation();
    const resolve = vi.fn(() => ({ note: { text: 'data' } }));
    services.providers.registerProvider({ id: 'notes', resolve });
    const definition = template('<% const n=1 %><%- n %> <%- note.text %>');
    definition.instructions = [
      definition.instructions[0]!,
      { id: 'two', content: '<% const n=2 %><%- n %> <%- Object.isFrozen(note) %>' },
      { id: 'off', enabled: false, content: '<%- notDefined %>' },
    ];
    definition.tools = [];
    const prepared = await prepare(definition);
    const { messages } = await context.buildMessages(prepared, build);
    const preview = await context.renderInstructions({
      definition,
      variables: prepared.environment,
      instructionIds: ['two', 'off', 'main'],
    });
    expect(preview).toEqual([
      { id: 'main', text: '1 data' },
      { id: 'two', text: '2 true' },
    ]);
    expect(messages.slice(0, 2)).toEqual(preview.map(({ text }) => ({ role: 'system', content: text, timestamp: 0 })));
    expect(resolve).toHaveBeenCalledOnce();
    definition.instructions[1]!.content = '<%- n %>';
    await expect(prepare(definition)).rejects.toMatchObject({ code: 'INVALID_NARRATIVE_TEMPLATE' });
  });

  it('rejects invalid references and cancelled preparation without writing', async () => {
    const { context, prepare, session } = invocation();
    await expect(prepare(template('<%- state.update.message %>'))).rejects.toMatchObject({
      code: 'INVALID_NARRATIVE_TEMPLATE',
    });
    await expect(
      context.prepareTurn({ definition: narrativeAgent(), session, input: 'x', signal: AbortSignal.abort() }),
    ).rejects.toThrow();
    expect(services.sessions.require('session').tipEntryId).toBeNull();
  });

  it('charges summaries in memory without writing and previews a limit without model calls', async () => {
    append('old', 'assistant', 'notes '.repeat(800));
    const { context, prepare, build, agent, provider } = invocation();
    const definition = template('Stay in role');
    definition.context.maxContextTokens = 700;
    const snapshot = await prepare(definition);
    const preview = await context.preview(snapshot, build);
    expect(preview.needsSummary).toBe(true);
    expect(provider.state.callCount).toBe(0);
    const before = db.prepare('SELECT total_changes() AS changes').get();
    provider.setResponses([fauxAssistantMessage('brief'), fauxAssistantMessage('reply')]);
    const result = await context.buildMessages(await prepare(definition), build);
    expect(result.messages).toMatchObject([
      { role: 'system' },
      { role: 'compactionSummary', summary: 'brief' },
      { content: '继续' },
    ]);
    expect(result.checkpoint().compactionId).toBeTruthy();
    const tokens = build.stats.usage.totalTokens;
    expect(tokens).toBeGreaterThan(0);
    const answer = await execute({ ...result, ...build, agent, modelConfigId: 'model' });
    expect(answer.usage.totalTokens).toBeGreaterThan(tokens);
    expect(db.prepare('SELECT total_changes() AS changes').get()).toEqual(before);
  });
});

it('rejects unavailable tools and stops a stalled Provider during preparation', async () => {
  const { context, prepare, session } = invocation();
  const definition = template('Hello');
  definition.tools = ['missing-tool'];
  await expect(prepare(definition)).rejects.toThrow('Unavailable tool');
  definition.tools = [];
  const abort = new AbortController();
  services.providers.registerProvider({ id: 'stalled', resolve: () => new Promise(() => {}) });
  const result = context.prepareTurn({ session, definition, input: 'hi', signal: abort.signal });
  abort.abort();
  await expect(result).rejects.toMatchObject({ name: 'AbortError' });
  expect(services.sessions.require('session').tipEntryId).toBeNull();
});

it('diagnoses the exact fixed-cost excess without sending fixed instructions or input to a model', async () => {
  const { context, prepare, build, provider } = invocation();
  const definition = template('private rule '.repeat(220));
  definition.context.maxContextTokens = 120;
  const prepared = await prepare(definition, 'private input');
  await expect(context.buildMessages(prepared, build)).rejects.toMatchObject({ code: 'CONTEXT_BUDGET_EXCEEDED' });
  const failure = build.stats.budgetFailure!;
  expect(failure.phase).toBe('initial');
  expect(failure.excessTokens).toBe(failure.nodes.reduce((sum, node) => sum + node.tokens, 0) - 120);
  expect(JSON.stringify(failure)).not.toContain('private');
  expect(provider.state.callCount).toBe(0);
});

function seedSummary() {
  const opening = append('past', 'assistant', 'already summarized');
  services.threads.appendSummary(
    { sessionId: 'session', threadId: 'main' },
    {
      id: 'prior',
      runId: opening.runId,
      parentId: opening.id,
      text: 'saved facts',
      tokensBefore: 120,
      firstKeptEntryId: null,
      coveredThroughEntryId: opening.id,
    },
  );
}

it('A24 refreshes variables, model limits and instructions without invalidating a committed summary', async () => {
  seedSummary();
  append('question', 'user', 'a'.repeat(2200));
  let label = 'first';
  const resolve = vi.fn(() => ({ note: label }));
  services.providers.registerProvider({ id: 'notes', resolve });
  const definition = template('old <%- note %>');
  definition.tools = [];
  const { prepare, context, build, provider } = invocation();
  const first = await context.buildMessages(await prepare(definition), build);
  expect(first.checkpoint().compactionId).toBe('prior');
  expect(first.messages[0]).toMatchObject({ content: 'old first' });
  label = 'second';
  definition.instructions[0]!.content = 'updated <%- note %>';
  build.agent.state.model = { ...build.agent.state.model, maxTokens: 256 };
  definition.context.maxContextTokens = 500;
  definition.context.summaryPrompt = 'new prompt';
  let prompt = '',
    previous = '';
  provider.setResponses([
    (ctx) => {
      prompt = String(ctx.messages[0]?.content);
      previous = JSON.parse(String(ctx.messages[1]?.content)).previousSummary;
      return fauxAssistantMessage('latest summary');
    },
  ]);
  const next = await context.buildMessages(await prepare(definition), build);
  expect(next.budget).toEqual({ input: 500, output: 256 });
  expect(prompt).toBe('new prompt');
  expect(previous).toBe('saved facts');
  expect(next.messages).toMatchObject([
    { content: 'updated second' },
    { summary: 'latest summary' },
    { content: '继续' },
  ]);
  expect(resolve).toHaveBeenCalledTimes(2);
  expect(provider.state.callCount).toBe(1);
  expect(services.threads.getContextHistory({ sessionId: 'session', threadId: 'main' }, 'question').summary?.id).toBe(
    'prior',
  );
});

it('A29 runs a registered Provider and Tool through the same instruction and tool loop and detaches both', async () => {
  const { prepare, turn, context, build, agent, provider } = invocation();
  const releaseProvider = services.providers.registerProvider({ id: 'map', resolve: () => ({ town: 'Riverbend' }) });
  const releaseTool = services.agents.registerTool<object, string, object>(
    {
      name: 'bearing',
      description: 'Directions',
      label: 'Directions',
      parameters: { type: 'object', properties: {} },
      execute: async () => ({ content: [{ type: 'text', text: 'North' }], details: 'bearing' }),
      errorDetails: () => '',
      validateResult() {},
      display: () => ({ label: 'Directions', summary: 'North' }),
    },
    () => ({}),
  );
  const definition = template('Travel to <%- town %>');
  definition.tools = ['bearing'];
  const { prepared, binding } = await turn(definition);
  agent.state.tools = binding.bind().tools;
  const built = await context.buildMessages(prepared, build);
  let last: unknown;
  provider.setResponses([
    fauxAssistantMessage(fauxToolCall('bearing', {}), { stopReason: 'toolUse' }),
    (ctx) => {
      last = ctx.messages;
      return fauxAssistantMessage('Take the northern road.');
    },
  ]);
  const output = await execute({ ...built, ...build, modelConfigId: 'model' });
  expect(output.usage.totalTokens).toBeGreaterThan(0);
  expect(JSON.stringify(last)).toContain('Travel to Riverbend');
  expect(JSON.stringify(last)).toContain('North');
  releaseTool();
  await expect(prepare(definition)).rejects.toThrow('Unavailable tool');
  releaseProvider();
  await expect(prepare(definition)).rejects.toMatchObject({ code: 'INVALID_NARRATIVE_TEMPLATE' });
});

it('A30 keeps a structural summary, history, material, input and tool suffix across reordered and empty instructions', async () => {
  seedSummary();
  append('user', 'user', 'station');
  append('reply', 'assistant', 'look around');
  services.worlds.update('world', {
    lorebook: {
      entries: [
        { id: 'port', title: 'Station', load: { mode: 'on_mention', keywords: ['station'] }, prompt: 'platform' },
      ],
    },
  });
  const { prepare, context, build } = invocation();
  const one = { id: 'one', content: 'station' },
    two = { id: 'two', content: 'second' };
  const batch = [
    fauxAssistantMessage(fauxToolCall('look', {}, { id: 'x' }), { stopReason: 'toolUse' }),
    {
      role: 'toolResult' as const,
      toolCallId: 'x',
      toolName: 'look',
      isError: false,
      timestamp: 1,
      content: [{ type: 'text' as const, text: 'found' }],
    },
  ];
  for (const instructions of [[], [one, two], [two, one, { ...one, id: 'copy' }], [one, { ...two, enabled: false }]]) {
    const definition = { ...narrativeAgent(), instructions };
    const built = await context.buildMessages(await prepare(definition, 'station'), build);
    const expected = [
      ...instructions
        .filter((i) => !('enabled' in i && i.enabled === false))
        .map((i) => ({ role: 'system', content: i.content })),
      { role: 'compactionSummary', summary: 'saved facts' },
      { role: 'user', content: 'station' },
      { role: 'assistant', content: [{ text: 'look around' }] },
      { role: 'user', content: expect.stringContaining('platform') },
      { role: 'user', content: 'station' },
    ];
    expect(built.messages).toMatchObject(expected);
    batch.forEach((item, i) => built.entries.set(item, 'entry-' + i));
    expect(await built.prepareNext(batch, false)).toMatchObject([...expected, ...batch]);
  }
});

it('A33 accepts an exact fit and reports protected tool costs on continuation without truncating a batch', async () => {
  const { prepare, context, build, provider } = invocation();
  const definition = template('A'.repeat(640));
  definition.context.maxContextTokens = 169;
  const built = await context.buildMessages(await prepare(definition, 'x'), build);
  expect(built.messages.at(-1)).toMatchObject({ role: 'user', content: 'x' });
  const batch = [
    fauxAssistantMessage(fauxToolCall('lookup', {}, { id: 't' }), { stopReason: 'toolUse' }),
    {
      role: 'toolResult' as const,
      toolCallId: 't',
      toolName: 'lookup',
      isError: false,
      timestamp: 1,
      content: [{ type: 'text' as const, text: 'B'.repeat(600) }],
    },
  ];
  batch.forEach((item, i) => built.entries.set(item, 'e' + i));
  await expect(built.prepareNext(batch, false)).rejects.toMatchObject({ code: 'CONTEXT_BUDGET_EXCEEDED' });
  const failure = build.stats.budgetFailure!;
  expect(failure.phase).toBe('continuation');
  expect(failure.excessTokens).toBe(failure.nodes.find((item) => item.name === 'requiredTools')?.tokens);
  expect(failure.excessTokens).toBeGreaterThan(150);
  expect(provider.state.callCount).toBe(0);
});

it('uses plain instructions without a session and never supplies implicit world data or tools', async () => {
  const { context, build } = invocation();
  const resolve = vi.fn(() => ({ note: 'ignored' }));
  services.providers.registerProvider({ id: 'notes', resolve });
  const history = vi.spyOn(services.threads, 'getContextHistory');
  const world = vi.spyOn(services.worlds, 'require');
  const request = { session: null, signal: build.signal, input: 'text' };
  const definition = { ...template('Translate'), tools: [] };
  const { prepared } = await context.prepareTurn({ ...request, definition });
  expect(prepared.environment.data).toEqual({});
  expect(prepared.instructions[0]?.text).toBe('Translate');
  await expect(
    context.prepareTurn({ ...request, definition: { ...template('<%- user.name %>'), tools: [] } }),
  ).rejects.toMatchObject({ code: 'INVALID_NARRATIVE_TEMPLATE' });
  await expect(context.prepareTurn({ ...request, definition: template('Translate') })).rejects.toThrow(
    'Unavailable tool',
  );
  expect(resolve).not.toHaveBeenCalled();
  expect(history).not.toHaveBeenCalled();
  expect(world).not.toHaveBeenCalled();
});

it('previews only tool declarations and builds identical input without reloading the world', async () => {
  const { turn, context, build } = invocation();
  services.worlds.update('world', {
    lorebook: {
      entries: [{ id: 'port', title: 'Port', prompt: 'Harbor', load: { mode: 'on_demand', description: 'Guide' } }],
    },
  });
  const world = vi.spyOn(services.worlds, 'require');
  const { prepared, binding } = await turn(template('Hello <%- user.name %>'));
  const bind = vi.spyOn(binding, 'bind');
  const preview = await context.preview(prepared, build);
  expect(preview.toolTokens).toBeGreaterThan(0);
  expect(bind).not.toHaveBeenCalled();
  expect(prepared).not.toHaveProperty('binding');
  expect(prepared.toolDeclarations[0]).not.toHaveProperty('execute');
  build.agent.state.tools = binding.bind().tools;
  const actual = await context.buildMessages(prepared, build);
  expect(actual.messages).toMatchObject(preview.groups.flatMap((group) => group.messages));
  expect(world).toHaveBeenCalledOnce();
});
