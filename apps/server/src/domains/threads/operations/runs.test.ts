import { replayAssistant } from '../../../shared/transcript.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createModels,
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxThinking,
  fauxToolCall,
  type TranscriptContext,
} from '@earendil-works/pi-ai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createServices, type Services } from '../../../app/services.js';
import { openDatabase } from '../../../infrastructure/database/connection.js';
import { EventHub } from '../../../infrastructure/events/event-hub.js';
import { narrativeAgent, worldPublication } from '../../../testing/fixtures.js';
import { createTurnService } from '../../../app/turn.js';
import { renderHistory } from '../../context/index.js';
import { createInputMeter } from '../../context/index.js';
import { createAgent } from '../../agent/index.js';
import { createRuntime, type Runtime } from './runs.js';
import { emptyUsage } from '../../agent/index.js';

describe('session narrative commands', () => {
  let root: string, db: ReturnType<typeof openDatabase>, services: Services, narrative: Runtime;
  let faux: ReturnType<typeof fauxProvider>, events: EventHub;
  let release: () => void;
  const target = { sessionId: 'session', threadId: 'main' };
  const submit = (input: string) => narrative.start({ input }, target);
  async function reconstruct(input: string) {
    const { prepared } = await createTurnService(services).prepareTurn({
      session: services.sessions.configuration('session'),
      threadId: 'main',
      throughEntryId: services.threads.tip(target),
      definition: services.agents.require('definition'),
      input,
      signal: new AbortController().signal,
    });
    return { ...prepared, rows: renderHistory([...prepared.history!.pages].flat()) };
  }
  function replace({ config }: { config: ReturnType<typeof narrativeAgent> }) {
    release();
    release = services.agents.register({ ...config, id: 'definition' });
  }
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'sr-run-'));
    db = openDatabase(':memory:');
    faux = fauxProvider({ models: [{ id: 'test-chat', reasoning: true }], tokenSize: { min: 512, max: 512 } });
    const model = faux.getModel(),
      registry = createModels();
    registry.setProvider(faux.provider);
    services = createServices(db, root, undefined, undefined, registry);
    services.models.create({
      id: 'model',
      name: 'model',
      providerId: model.provider,
      modelId: model.id,
      credentialRef: 'key',
    });
    release = services.agents.register({ ...narrativeAgent(), id: 'definition' });
    services.worlds.create({
      id: 'world',
      name: 'World',
      specVersion: '0.8',
      publication: worldPublication(),
      characters: [{ id: 'player', name: 'Player', user_selectable: true }],
      openings: [{ id: 'start', name: 'Start', content: '开场' }],
      lorebook: {
        entries: [
          {
            id: 'ledger',
            title: 'Ledger',
            prompt: 'Meet at the east gate.',
            load: { mode: 'on_demand', description: 'Departure records' },
          },
        ],
      },
    });
    services.sessions.create({
      id: 'session',
      worldId: 'world',
      userCharacterId: 'player',
      runtimeConfig: { agentId: 'definition', apiModelConfigId: 'model' },
    });
    events = new EventHub();
    narrative = createRuntime({
      ...services,
      resolveStageCaller: () => {
        throw Error('unexpected binding');
      },
      events,
      context: createTurnService(services),
      createAgent: () => createAgent(registry, model, async () => 'fixture'),
    });
  });
  afterEach(async () => {
    await narrative.shutdown();
    db.close();
    rmSync(root, { recursive: true, force: true });
  });
  function terminal() {
    return new Promise<string>((resolve) => {
      const off = events.subscribe('session', (event) => {
        if (event.event === 'run.completed' || event.event === 'run.stopped') {
          off();
          resolve(event.event);
        }
      });
    });
  }

  it('saves literal input once and reuses it in the receipt, event and model context', async () => {
    const done = terminal();
    let published: unknown;
    events.subscribe('session', (e) => {
      if (e.event === 'run.created') published = e.data.messages;
    });
    let modelInput: unknown;
    faux.setResponses([
      (ctx) => {
        modelInput = ctx.messages.at(-1)?.content;
        return fauxAssistantMessage('好。');
      },
    ]);
    const receipt = await submit('<%- user.name %> <%%- missing %>');
    expect(receipt.userMessage.content).toBe('<%- user.name %> <%%- missing %>');
    expect(published).toMatchObject([{ id: receipt.userEntryId, content: receipt.userMessage.content }]);
    expect(await done).toBe('run.completed');
    expect(modelInput).toBe(receipt.userMessage.content);
    expect(services.threads.getRun({ sessionId: 'session', threadId: 'main' }, receipt.runId).messages[0]).toEqual(
      receipt.userMessage,
    );
  });

  it('rejects invalid submissions before persistence and releases admission for retry', async () => {
    for (const source of ['', '  ', 'a'.repeat(100001)]) {
      await expect(submit(source)).rejects.toThrow();
      expect(services.threads.getHistory({ sessionId: 'session', threadId: 'main' })).toHaveLength(0);
      expect(services.cache.hasActiveRun('session')).toBe(false);
    }
    const submitting = submit('<%- user.name %>');
    await expect(submit('duplicate')).rejects.toThrow('RUN_ALREADY_ACTIVE');
    await expect(submitting).resolves.toHaveProperty('userEntryId');
  });

  it('publishes no terminal state when both result insertion and settlement fail, then recovers once', async () => {
    const observed: unknown[] = [];
    events.subscribe('session', (e) => observed.push(e.event === 'run.tool' ? e.data.tool : e.event));
    db.exec(`CREATE TEMP TRIGGER reject_result BEFORE INSERT ON entries WHEN NEW.role = 'toolResult'
      BEGIN SELECT RAISE(ABORT, 'result storage unavailable'); END`);
    faux.setResponses([
      fauxAssistantMessage(fauxToolCall('read_materials', { ids: ['ledger'] }, { id: 'read' }), {
        stopReason: 'toolUse',
      }),
    ]);
    const { runId } = await submit('查账');
    await vi.waitFor(() => expect(services.cache.hasActiveRun('session')).toBe(false));
    expect(observed).toEqual(['run.created', expect.objectContaining({ status: 'running', toolCallId: 'read' })]);
    expect(services.threads.getRun({ sessionId: 'session', threadId: 'main' }, runId)).toMatchObject({
      status: 'running',
      tools: [{ status: 'running' }],
    });
    await expect(submit('新输入')).rejects.toThrow('RUN_ALREADY_ACTIVE');
    db.exec('DROP TRIGGER reject_result');
    services.threads.recoverInterruptedRuns();
    services.threads.recoverInterruptedRuns();
    expect(services.threads.getRun({ sessionId: 'session', threadId: 'main' }, runId)).toMatchObject({
      status: 'stopped',
      tools: [{ status: 'interrupted' }],
    });
    expect(
      services.threads.getHistory({ sessionId: 'session', threadId: 'main' }).filter((e) => e.role === 'toolResult'),
    ).toHaveLength(1);
  });

  it('releases pending template admissions during shutdown', async () => {
    const submitting = submit('<%- user.name %>');
    const rejected = expect(submitting).rejects.toThrow();
    await narrative.shutdown();
    await rejected;
    expect(services.threads.getHistory({ sessionId: 'session', threadId: 'main' })).toHaveLength(0);
    expect(services.cache.hasActiveRun('session')).toBe(false);
  });

  it.each([null, 'off', 'high'] as const)(
    'applies thinking level %s to the narrative provider, including tool continuation',
    async (level) => {
      services.sessions.update('session', { expectedModelConfigId: 'model', runtimeConfig: { thinkingLevel: level } });
      const levels: unknown[] = [];
      faux.setResponses([
        (_context, options) => {
          levels.push(options?.reasoning);
          return fauxAssistantMessage(fauxToolCall('read_materials', { ids: ['ledger'] }, { id: 'probe' }), {
            stopReason: 'toolUse',
          });
        },
        (_context, options) => {
          levels.push(options?.reasoning);
          return fauxAssistantMessage('东门。');
        },
      ]);
      const done = terminal();
      await submit('读账本');
      expect(await done).toBe('run.completed');
      // Pi omits reasoning on the wire for an Agent with thinking disabled.
      const expected = level === 'high' ? 'high' : undefined;
      expect(levels).toEqual([expected, expected]);
    },
  );

  it('commits each thinking prefix before publishing it, then starts body offsets at zero', async () => {
    const updates: unknown[] = [];
    events.subscribe('session', (event) => {
      if (event.event !== 'run.delta') return;
      const run = services.threads.getRun({ sessionId: 'session', threadId: 'main' }, String(event.data.runId));
      updates.push({ ...event.data, saved: run.messages.at(-1) });
    });
    faux.setResponses([fauxAssistantMessage([fauxThinking('甲🙂'), fauxThinking('乙'), fauxText('答')])]);
    const done = terminal();
    await submit('问');
    expect(await done).toBe('run.completed');
    expect(updates).toMatchObject([
      {
        offset: 0,
        reasoningOffset: 0,
        messages: [{ delta: { content: '', reasoning_content: '甲🙂' } }],
        saved: { content: '', reasoning_content: '甲🙂', status: 'streaming' },
      },
      { offset: 0, reasoningOffset: 3, saved: { content: '', reasoning_content: '甲🙂乙' } },
      {
        offset: 0,
        reasoningOffset: 4,
        messages: [{ delta: { content: '答' } }],
        saved: { content: '答', reasoning_content: '甲🙂乙' },
      },
      {
        offset: 1,
        messages: [{ snapshot: { content: '答', reasoning_content: '甲🙂乙' } }],
        saved: { status: 'complete', reasoning_content: '甲🙂乙' },
      },
    ]);
  });

  it.each(['stop', 'overflow', 'cancel'] as const)(
    'keeps thinking-only output on %s without retrying it',
    async (mode) => {
      const thought = fauxThinking('已接收');
      faux.setResponses([
        fauxAssistantMessage(
          thought,
          mode === 'overflow' ? { stopReason: 'error', errorMessage: 'context_length_exceeded' } : {},
        ),
      ]);
      if (mode === 'cancel')
        events.subscribe('session', (event) => {
          if (event.event === 'run.delta' && event.data.status === 'streaming')
            narrative.stop(target, String(event.data.runId));
        });
      const done = terminal();
      const { runId } = await submit('问');
      expect(await done).toBe('run.stopped');
      const run = services.threads.getRun({ sessionId: 'session', threadId: 'main' }, runId);
      expect(run.messages.at(-1)).toMatchObject({ content: '', reasoning_content: '已接收' });
      expect(faux.state.callCount).toBe(1);
      if (mode === 'stop') expect(run.stopReason).toBe('model_output_invalid');
      if (mode === 'cancel') expect(run.stopReason).toBe('cancelled');
    },
  );

  it('settles an unavailable saved level before contacting the provider and permits a reset', async () => {
    db.prepare("UPDATE sessions SET runtime_config=json_set(runtime_config,'$.thinking_level','max') WHERE id=?").run(
      'session',
    );
    await expect(submit('读账本')).rejects.toThrow('MODEL_CAPABILITY_UNSUPPORTED');
    expect(services.threads.getHistory({ sessionId: 'session', threadId: 'main' })).toHaveLength(0);
    expect(faux.state.callCount).toBe(0);
    expect(
      services.sessions.update('session', { expectedModelConfigId: 'model', runtimeConfig: { thinkingLevel: null } })
        .runtimeConfig.thinkingLevel,
    ).toBeNull();
  });

  it('stores tool calls and results in order, exposes just dialogue, and replays the same pair', async () => {
    faux.setResponses([
      fauxAssistantMessage(
        [fauxText('查账🙂'), fauxToolCall('read_materials', { ids: ['ledger'] }, { id: 'call-1' })],
        { stopReason: 'toolUse' },
      ),
      fauxAssistantMessage('东门见。'),
    ]);
    const done = terminal();
    const { runId } = await submit('从哪里出发？');
    expect(await done).toBe('run.completed');
    const run = services.threads.getRun({ sessionId: 'session', threadId: 'main' }, runId);
    expect(run.messages.map((item) => item.content)).toEqual(['从哪里出发？', '查账🙂', '东门见。']);
    expect(faux.state.callCount).toBe(2);
    const rows = services.threads.getHistory({ sessionId: 'session', threadId: 'main' });
    expect(rows.map((item) => item.type)).toEqual(['message', 'message', 'message', 'message']);
    let replay: unknown;
    faux.setResponses([
      (context) => {
        replay = context.messages.filter((item) => item.role === 'toolResult');
        return fauxAssistantMessage('是东门。');
      },
    ]);
    const next = terminal();
    await submit('再确认一次。');
    expect(await next).toBe('run.completed');
    expect(replay).toMatchObject([{ toolCallId: 'call-1', toolName: 'read_materials' }]);
  });

  it('keeps a mixed parallel batch paired and exposes only committed display summaries', async () => {
    const received: unknown[] = [];
    events.subscribe('session', (event) => {
      if (event.event !== 'run.tool') return;
      const view = services.threads.getRun({ sessionId: 'session', threadId: 'main' }, String(event.data.runId));
      received.push({ tool: event.data.tool, snapshot: view.tools });
    });
    const mixed = [
      fauxThinking('思考'),
      fauxText('查账'),
      fauxToolCall('read_materials', { ids: ['ledger', 'missing', 'ledger'] }, { id: 'A' }),
      fauxText('再查'),
      fauxToolCall('read_materials', { ids: ['missing'] }, { id: 'B' }),
    ];
    faux.setResponses([fauxAssistantMessage(mixed, { stopReason: 'toolUse' }), fauxAssistantMessage('查好了')]);
    const done = terminal();
    const { runId } = await submit('查');
    expect(await done).toBe('run.completed');
    const [, assistant, first, second] = services.threads.getHistory({ sessionId: 'session', threadId: 'main' });
    expect(assistant?.payload).toMatchObject({ message: { content: mixed } });
    const ledger = { kind: 'lorebook', id: 'ledger' };
    expect(first?.payload).toMatchObject({ message: { toolCallId: 'A', details: [ledger, ledger] } });
    expect(second?.payload).toMatchObject({ message: { toolCallId: 'B', details: [] } });
    expect(second?.parentId).toBe(first?.id);
    const run = services.threads.getRun({ sessionId: 'session', threadId: 'main' }, runId);
    expect(run.messages.map((m) => m.content)).toEqual(['查', '查账再查', '查好了']);
    expect(run.tools).toMatchObject(
      ['A', 'B'].map((toolCallId, order) => ({
        toolCallId,
        order,
        status: 'success',
        assistantEntryId: assistant?.id,
        afterMessageId: assistant?.id,
      })),
    );
    expect(received).toMatchObject([
      { tool: { status: 'running', toolCallId: 'A' } },
      { tool: { status: 'running', toolCallId: 'B' } },
      { tool: run.tools[0], snapshot: [run.tools[0], { status: 'running' }] },
      { tool: run.tools[1], snapshot: run.tools },
    ]);
    expect(JSON.stringify(received)).not.toMatch(/ledger|missing|east gate|思考/);
  });

  it('closes every declared call when interrupted at the first start', async () => {
    const states: unknown[] = [];
    events.subscribe('session', (event) => {
      if (event.event !== 'run.tool') return;
      states.push(event.data.tool);
      if (states.length === 1) narrative.stop(target, String(event.data.runId));
    });
    faux.setResponses([
      fauxAssistantMessage(
        ['A', 'B'].map((id) => fauxToolCall('read_materials', { ids: ['ledger'] }, { id })),
        { stopReason: 'toolUse' },
      ),
    ]);
    const done = terminal();
    const { runId, userEntryId } = await submit('停止');
    expect(await done).toBe('run.stopped');
    const run = services.threads.getRun({ sessionId: 'session', threadId: 'main' }, runId);
    expect(run.messages.map((m) => m.id)).toEqual([userEntryId]);
    expect(run.tools).toMatchObject(
      ['A', 'B'].map((toolCallId) => ({ toolCallId, status: 'interrupted', afterMessageId: userEntryId })),
    );
    expect(states.slice(-2)).toEqual(run.tools);
    expect(services.threads.getHistory({ sessionId: 'session', threadId: 'main' }).map((row) => row.role)).toEqual([
      'user',
      'assistant',
      'toolResult',
      'toolResult',
    ]);
  });

  it('replays one keyword snapshot and one batch, suppressing later mentions only for successful identities', async () => {
    const mention = (id: string) => ({
      id,
      title: id,
      prompt: '<正文>',
      load: { mode: 'on_mention' as const, keywords: ['触发'] },
    });
    services.worlds.update('world', {
      lorebook: {
        entries: [
          mention('station'),
          {
            id: 'ledger',
            title: '账本',
            prompt: '记账正文',
            load: { mode: 'on_demand', description: '账本目录' },
          },
        ],
      },
    });
    const calls = ['A', 'B'].map((id, i) =>
      fauxToolCall('read_materials', { ids: i ? ['missing'] : ['ledger'] }, { id }),
    );
    faux.setResponses([
      fauxAssistantMessage([fauxText('查找'), ...calls], { stopReason: 'toolUse' }),
      fauxAssistantMessage('回复'),
    ]);
    const done = terminal();
    await submit('触发');
    expect(await done).toBe('run.completed');
    const rows = services.threads.getHistory({ sessionId: 'session', threadId: 'main' });
    expect(rows.map((row) => [row.type, row.role])).toEqual([
      ['material', null],
      ['message', 'user'],
      ['message', 'assistant'],
      ['message', 'toolResult'],
      ['message', 'toolResult'],
      ['message', 'assistant'],
    ]);
    expect(rows[0]?.payload).toEqual({
      text: '【世界书 · station】\n&lt;正文&gt;',
      details: [{ kind: 'lorebook', id: 'station' }],
    });
    services.worlds.update('world', { lorebook: { entries: ['station', 'ledger', 'missing'].map(mention) } });
    const prepared = await reconstruct('触发');
    expect(prepared.loadedMaterials.map((m) => m.id)).toEqual(['missing']);
    expect(prepared.rows.filter((row) => row.message.role === 'toolResult')).toHaveLength(2);
    expect(prepared.rows.find((row) => row.entryId === rows[0]?.id)?.message.content).toBe(
      '<material kind="lorebook" id="station">\n【世界书 · station】\n&amp;lt;正文&amp;gt;\n</material>',
    );
  });

  it('separates reused IDs and keeps Pi validation errors out of public output', async () => {
    const call = (args: Record<string, string[]>) => fauxToolCall('read_materials', args, { id: 'same' });
    faux.setResponses([
      fauxAssistantMessage(call({}), { stopReason: 'toolUse' }),
      fauxAssistantMessage(call({ ids: ['ledger'] }), { stopReason: 'toolUse' }),
      fauxAssistantMessage('结束'),
    ]);
    const done = terminal();
    const { runId, userEntryId } = await submit('查');
    expect(await done).toBe('run.completed');
    const run = services.threads.getRun({ sessionId: 'session', threadId: 'main' }, runId);
    expect(run.tools.map((t) => t.status)).toEqual(['failed', 'success']);
    expect(run.tools.every((t) => t.afterMessageId === userEntryId && t.toolCallId === 'same')).toBe(true);
    expect(new Set(run.tools.map((t) => t.assistantEntryId)).size).toBe(2);
    expect(JSON.stringify(run)).not.toMatch(/east gate|ledger|Validation failed/);
    const results = services.threads
      .getHistory({ sessionId: 'session', threadId: 'main' })
      .filter((row) => row.role === 'toolResult');
    expect(results[0]?.payload.message).toMatchObject({ isError: true, details: {} });
    expect(results[1]?.payload.message).toMatchObject({
      isError: false,
      details: [{ kind: 'lorebook', id: 'ledger' }],
    });
    expect(services.threads.listRuns({ sessionId: 'session', threadId: 'main' }).items[0]).toEqual(run);
  });

  it('rejects duplicate IDs before dispatch and excludes the invalid group from replay', async () => {
    const call = () => fauxToolCall('read_materials', { ids: ['ledger'] }, { id: 'duplicate' });
    faux.setResponses([fauxAssistantMessage([fauxText('前缀'), call(), call()], { stopReason: 'toolUse' })]);
    const done = terminal();
    const { runId } = await submit('查');
    expect(await done).toBe('run.stopped');
    expect(services.threads.getRun({ sessionId: 'session', threadId: 'main' }, runId)).toMatchObject({
      stopReason: 'model_output_invalid',
      tools: [],
    });
    expect(services.threads.getHistory({ sessionId: 'session', threadId: 'main' }).at(-1)).toMatchObject({
      status: 'partial',
      extData: { invalidCalls: true },
    });
    const messages = (await reconstruct('next')).rows;
    expect(JSON.stringify(messages)).not.toContain('duplicate');
  });

  it('keeps a length-rejected batch as failed and scans only spoken text', async () => {
    const calls = ['A', 'B'].map((id) => fauxToolCall('read_materials', { ids: ['ledger'] }, { id }));
    faux.setResponses([
      fauxAssistantMessage([fauxThinking('机密'), fauxText('东'), ...calls, fauxText('门')], { stopReason: 'length' }),
    ]);
    const done = terminal();
    const { runId } = await submit('查');
    expect(await done).toBe('run.stopped');
    const run = services.threads.getRun({ sessionId: 'session', threadId: 'main' }, runId);
    expect(run.stopReason).toBe('output_limit_reached');
    expect(run.tools.map((t) => t.status)).toEqual(['failed', 'failed']);
    expect((await reconstruct('next')).history?.scanMessages).toEqual(['查', '东门']);
    expect(faux.state.callCount).toBe(1);
  });

  it('does not accept a second result after a write failure, settling all remaining calls as interrupted', async () => {
    const { threads } = services;
    const failure = vi.spyOn(threads, 'appendToolResult').mockImplementationOnce(() => {
      throw Error('write failed');
    });
    const calls = ['A', 'B'].map((id) => fauxToolCall('read_materials', { ids: ['ledger'] }, { id }));
    faux.setResponses([fauxAssistantMessage(calls, { stopReason: 'toolUse' })]);
    const done = terminal();
    const { runId } = await submit('查');
    expect(await done).toBe('run.stopped');
    expect(failure).toHaveBeenCalledTimes(1);
    expect(threads.getRun({ sessionId: 'session', threadId: 'main' }, runId)).toMatchObject({
      stopReason: 'message_persist_failed',
      tools: [{ status: 'interrupted' }, { status: 'interrupted' }],
    });
    expect(faux.state.callCount).toBe(1);
  });

  it('stops from the admission event and releases the permit before terminal delivery', async () => {
    const off = events.subscribe('session', (event) => {
      if (event.event === 'run.created') narrative.stop(target, String(event.data.runId));
    });
    const done = terminal();
    const receipt = await submit('等一下');
    expect(await done).toBe('run.stopped');
    off();
    expect(services.threads.getRun({ sessionId: 'session', threadId: 'main' }, receipt.runId)).toMatchObject({
      stopReason: 'cancelled',
      messages: [receipt.userMessage],
    });
    faux.setResponses([fauxAssistantMessage('继续。')]);
    const next = terminal();
    await submit('继续');
    expect(await next).toBe('run.completed');
  });

  function opening(content: string) {
    services.sessions.createOpening('session', 'opening', {
      id: 'opening-message',
      parentId: null,
      timestamp: 1,
      payload: { message: replayAssistant(content, 1) },
    });
  }

  it('compresses old story before a tool continuation and keeps the pending input and tool pair', async () => {
    opening('A'.repeat(3600));
    const definition = structuredClone(services.agents.require('definition'));
    replace({
      config: {
        ...definition,
        context: {
          ...definition.context,
          maxContextTokens: 2100,
          maxOutputTokens: 400,
        },
      },
    });
    services.worlds.update('world', {
      lorebook: {
        entries: [
          {
            id: 'ledger',
            title: 'Ledger',
            prompt: 'X'.repeat(6000),
            load: { mode: 'on_demand', description: 'Departure records' },
          },
        ],
      },
    });
    const seen: string[] = [];
    events.subscribe('session', (event) => seen.push(event.event));
    const tool = fauxToolCall('read_materials', { ids: ['ledger'] }, { id: 'lookup' });
    let continued: string[] = [];
    faux.setResponses([
      fauxAssistantMessage(tool, { stopReason: 'toolUse' }),
      fauxAssistantMessage('旧客栈的摘要。'),
      (context) => {
        continued = context.messages.map((row) => row.role);
        return fauxAssistantMessage('查到了。');
      },
    ]);
    const done = terminal();
    const { runId } = await submit('查账');
    expect(await done).toBe('run.completed');
    expect(seen.indexOf('run.summarized')).toBeGreaterThan(seen.indexOf('run.tool'));
    const history = services.threads.getHistory({ sessionId: 'session', threadId: 'main' });
    expect(history.map((row) => row.type)).toEqual([
      'message',
      'message',
      'message',
      'message',
      'compaction',
      'message',
    ]);
    expect(history[4]!.extData).toMatchObject({ firstKeptEntryId: history[1]!.id });
    expect(history[4]!.parentId).toBe(history[3]!.id);
    expect(continued.slice(-3)).toEqual(['user', 'assistant', 'toolResult']);
    expect(faux.state.callCount).toBe(3);
    expect(services.threads.getRun({ sessionId: 'session', threadId: 'main' }, runId).usage).toEqual(
      services.threads.recordedUsage({ sessionId: 'session', threadId: 'main' }),
    );
    const restored = services.threads.getContextHistory({ sessionId: 'session', threadId: 'main' }, history.at(-1)!.id);
    expect([...restored.pages].flat().map((row) => row.id)).toEqual([
      history[1]!.id,
      history[2]!.id,
      history[3]!.id,
      history[5]!.id,
    ]);
  });

  function smallBudget(tail = '按掌柜视角。') {
    const definition = structuredClone(services.agents.require('definition'));
    replace({
      config: {
        ...definition,
        instructions: [...definition.instructions, { id: 'tail', enabled: true, content: tail }],
        context: { ...definition.context, maxContextTokens: 600, maxOutputTokens: 700 },
      },
    });
  }

  it('keeps instructions before the summary and current input last', async () => {
    smallBudget();
    opening('旧'.repeat(3300));
    const responses = [];
    responses.push(fauxAssistantMessage('旧事摘要'));
    let request = '';
    faux.setResponses([
      ...responses,
      (context) => {
        request = JSON.stringify(context.messages);
        return fauxAssistantMessage('上菜了。');
      },
    ]);
    const done = terminal();
    await submit('开门迎客');
    expect(await done).toBe('run.completed');
    expect(request).not.toContain('旧旧旧');
    expect(request.indexOf('开门迎客')).toBeGreaterThan(-1);
    expect(request.indexOf('按掌柜视角')).toBeGreaterThan(-1);
    expect(request.indexOf('按掌柜视角')).toBeLessThan(request.indexOf('开门迎客'));
    const receipts = services.threads.getHistory({ sessionId: 'session', threadId: 'main' });
    expect(receipts.filter((entry) => entry.type === 'compaction')).toHaveLength(1);
  });

  it('commits an effective summary even if the subsequent main request fails', async () => {
    smallBudget();
    opening('old '.repeat(900));
    faux.setResponses([
      fauxAssistantMessage('saved summary'),
      fauxAssistantMessage('', { stopReason: 'error', errorMessage: 'failed' }),
    ]);
    const failed = terminal();
    await submit('first');
    expect(await failed).toBe('run.stopped');
    const summary = services.threads
      .getHistory({ sessionId: 'session', threadId: 'main' })
      .find((e) => e.type === 'compaction');
    expect(summary).toBeDefined();
    const restarted = createServices(db, root);
    expect(restarted.threads.getContextHistory(target, services.threads.tip(target)!).summary?.id).toBe(summary!.id);
    let seen = '';
    faux.setResponses([
      (ctx) => {
        seen = JSON.stringify(ctx.messages);
        return fauxAssistantMessage('ok');
      },
    ]);
    const second = terminal();
    await submit('second');
    expect(await second).toBe('run.completed');
    expect(seen).toContain('saved summary');
    expect(
      services.threads.getHistory({ sessionId: 'session', threadId: 'main' }).filter((e) => e.type === 'compaction'),
    ).toHaveLength(1);
  });

  it('uses the definition summary prompt and only the selected history in a separate request', async () => {
    smallBudget();
    const definition = structuredClone(services.agents.require('definition'));
    const summaryPrompt = '只输出两行诗。';
    replace({
      config: {
        ...definition,
        instructions: [{ id: 'preface', enabled: true, content: '前置指令' }, ...definition.instructions],
        context: { ...definition.context, summaryPrompt },
      },
    });
    const old = '第一天。'.repeat(500);
    opening(old);
    const poem = '  故人来\n炉火暖\n';
    let request: TranscriptContext | undefined;
    const deltas: string[] = [];
    events.subscribe('session', (event) => {
      if (event.event === 'run.delta') deltas.push(JSON.stringify(event.data.messages));
    });
    faux.setResponses([
      (ctx) => {
        request = ctx;
        return fauxAssistantMessage(poem);
      },
      fauxAssistantMessage('开席。'),
    ]);
    const done = terminal();
    await submit('请客入座');
    expect(await done).toBe('run.completed');
    expect(request?.messages).toEqual([
      { role: 'system', content: summaryPrompt, timestamp: expect.any(Number) },
      { role: 'user', content: JSON.stringify({ history: '[Assistant]: ' + old }), timestamp: expect.any(Number) },
    ]);
    expect(
      services.threads.getHistory({ sessionId: 'session', threadId: 'main' }).find((row) => row.type === 'compaction')
        ?.payload.summary,
    ).toBe(poem);
    expect(deltas.join('')).not.toContain('故人来');
    expect(deltas.join('')).toContain('开席');
  });

  it.each([539, 540])('evaluates the rolling trigger with %i estimated tokens out of 600', async (estimated) => {
    services.worlds.update('world', { lorebook: { entries: [] } });
    smallBudget('F'.repeat(640));
    // ASCII costs one token per four characters. Instructions, input and three message envelopes cost 173.
    opening('A'.repeat((estimated - 173) * 4));
    let maxTokens: number | undefined;
    faux.setResponses(
      estimated === 539
        ? [fauxAssistantMessage('ok')]
        : [
            (_ctx, options) => {
              maxTokens = options?.maxTokens;
              return fauxAssistantMessage('S'.repeat(1100));
            },
            fauxAssistantMessage('ok'),
          ],
    );
    const done = terminal();
    await submit('I');
    expect(await done).toBe('run.completed');
    expect(faux.state.callCount).toBe(estimated === 539 ? 1 : 2);
    if (estimated === 540) {
      // A single old entry is removed. Its entire replacement (including Pi's envelope)
      // targets floor((600 - 169) * 0.60). A longer valid result can still be adopted.
      const envelope = createInputMeter().size({
        role: 'compactionSummary',
        summary: '',
        tokensBefore: estimated,
        timestamp: 0,
      });
      expect(maxTokens).toBe(258 - envelope);
      expect(
        services.threads
          .getHistory({ sessionId: 'session', threadId: 'main' })
          .some((entry) => entry.type === 'compaction'),
      ).toBe(true);
    }
  });

  it('sends a request above the soft trigger when all its content is protected', async () => {
    services.worlds.update('world', { lorebook: { entries: [] } });
    smallBudget('F'.repeat(539 * 4));
    faux.setResponses([fauxAssistantMessage('ok')]);
    const done = terminal();
    await submit('input');
    expect(await done).toBe('run.completed');
    expect(faux.state.callCount).toBe(1);
    expect(
      services.threads
        .getHistory({ sessionId: 'session', threadId: 'main' })
        .some((entry) => entry.type === 'compaction'),
    ).toBe(false);
  });

  it.each([
    ['empty', fauxAssistantMessage('   ')],
    ['truncated', fauxAssistantMessage('半句', { stopReason: 'length' })],
    ['tool call', fauxAssistantMessage([fauxText('查账'), fauxToolCall('read_materials', { ids: ['ledger'] })])],
    ['provider error', fauxAssistantMessage('', { stopReason: 'error', errorMessage: 'fixture' })],
  ] as const)('counts a %s summary response without saving a checkpoint', async (_name, reply) => {
    smallBudget();
    opening('旧'.repeat(3300));
    faux.setResponses([reply]);
    const done = terminal();
    const { runId } = await submit('开门');
    expect(await done).toBe('run.stopped');
    expect(services.threads.getRun({ sessionId: 'session', threadId: 'main' }, runId)).toMatchObject({
      stopReason: 'summary_failed',
      usage: { totalTokens: expect.any(Number) },
    });
    expect(services.threads.getHistory({ sessionId: 'session', threadId: 'main' }).map((entry) => entry.type)).toEqual([
      'message',
      'message',
    ]);
  });

  it('reports fixed definition costs before starting a request', async () => {
    smallBudget('规则'.repeat(2400));
    const done = terminal();
    const { runId } = await submit('上菜');
    expect(await done).toBe('run.stopped');
    const run = services.threads.getRun({ sessionId: 'session', threadId: 'main' }, runId);
    expect(run).toMatchObject({
      stopReason: 'context_budget_exceeded',
      usage: emptyUsage(),
      budgetFailure: {
        kind: 'fixed',
        inputLimit: 600,
        nodes: expect.arrayContaining([{ name: 'instructions', tokens: 3604 }]),
      },
    });
    expect(run.budgetFailure?.nodes.map((n) => n.name)).toEqual([
      'instructions',
      'tools',
      'materials',
      'input',
      'requiredTools',
    ]);
  });

  it('counts a rejected summary without advancing the checkpoint', async () => {
    smallBudget();
    opening('旧'.repeat(3300));
    faux.setResponses([fauxAssistantMessage('长'.repeat(4000))]);
    const done = terminal();
    const { runId } = await submit('上菜');
    expect(await done).toBe('run.stopped');
    expect(faux.state.callCount).toBe(1);
    expect(services.threads.getRun({ sessionId: 'session', threadId: 'main' }, runId)).toMatchObject({
      stopReason: 'summary_capacity_exceeded',
      usage: { totalTokens: expect.any(Number) },
      budgetFailure: { kind: 'summary' },
    });
    expect(services.threads.getHistory({ sessionId: 'session', threadId: 'main' }).map((entry) => entry.type)).toEqual([
      'message',
      'message',
    ]);
  });

  it('summarizes an earlier tool batch inside the live turn while retaining the original player entry', async () => {
    const definition = structuredClone(services.agents.require('definition'));
    replace({
      config: {
        ...definition,
        context: {
          ...definition.context,
          maxContextTokens: 1600,
          maxOutputTokens: 400,
        },
      },
    });
    services.worlds.update('world', {
      lorebook: {
        entries: ['one', 'two'].map((id) => ({
          id,
          title: id,
          prompt: id.repeat(1200),
          load: { mode: 'on_demand', description: id },
        })),
      },
    });
    const call = (id: string) =>
      fauxAssistantMessage(fauxToolCall('read_materials', { ids: [id] }, { id }), { stopReason: 'toolUse' });
    let actual: unknown,
      summaryRequest = '';
    faux.setResponses([
      call('one'),
      call('two'),
      (context) => {
        summaryRequest = JSON.stringify(context.messages);
        return fauxAssistantMessage('先查过第一册。');
      },
      (context) => {
        actual = context.messages;
        return fauxAssistantMessage('两册已查。');
      },
    ]);
    const done = terminal();
    const receipt = await submit('依次查两册');
    expect(await done).toBe('run.completed');
    expect(JSON.stringify(actual)).toContain('依次查两册');
    expect(JSON.stringify(actual)).not.toContain('oneoneone');
    expect(JSON.stringify(actual)).toContain('twotwotwo');
    const tip = services.sessions.require('session').tipEntryId!;
    const restored = services.threads.getContextHistory({ sessionId: 'session', threadId: 'main' }, tip);
    expect(faux.state.callCount).toBe(4);
    expect(summaryRequest).toContain('oneoneone');
    expect(summaryRequest).not.toContain('依次查两册');
    expect(summaryRequest).not.toContain('twotwotwo');
    expect(restored.summary?.extData.retainedInputEntryId).toBe(receipt.userEntryId);
    const restoredEntries = [...restored.pages].flat();
    expect(restoredEntries.map((row) => row.role)).toEqual(['user', 'assistant', 'toolResult', 'assistant']);
    expect(restoredEntries[0]?.id).toBe(receipt.userEntryId);
  });

  it('cancels during summary preparation without adopting a checkpoint or leaking a request', async () => {
    smallBudget();
    opening('旧'.repeat(3300));
    events.subscribe('session', (event) => {
      if (event.event === 'run.summarizing') narrative.stop(target, String(event.data.runId));
    });
    const done = terminal();
    const { runId } = await submit('上菜');
    expect(await done).toBe('run.stopped');
    expect(services.threads.getRun({ sessionId: 'session', threadId: 'main' }, runId)).toMatchObject({
      stopReason: 'cancelled',
      usage: emptyUsage(),
    });
    expect(services.threads.getHistory({ sessionId: 'session', threadId: 'main' }).map((entry) => entry.type)).toEqual([
      'message',
      'message',
    ]);
  });

  it('counts an in-flight summary request on cancellation and keeps the previous history', async () => {
    smallBudget();
    opening('旧'.repeat(3300));
    let release!: () => void;
    const providerFinished = new Promise<void>((resolve) => {
      release = resolve;
    });
    faux.setResponses([
      async () => {
        narrative.stop(target, runId);
        await providerFinished;
        return fauxAssistantMessage('迟到的摘要');
      },
    ]);
    const done = terminal();
    const { runId } = await submit('上菜');
    try {
      expect(await done).toBe('run.stopped');
    } finally {
      release();
    }
    expect(services.threads.getRun({ sessionId: 'session', threadId: 'main' }, runId)).toMatchObject({
      stopReason: 'cancelled',
      usage: { complete: false },
    });
    expect(
      services.threads
        .getHistory({ sessionId: 'session', threadId: 'main' })
        .some((entry) => entry.type === 'compaction'),
    ).toBe(false);
  });

  it('allows one overflow recovery without replaying input or the failed assistant response', async () => {
    smallBudget();
    opening('A'.repeat(180));
    let retries = 0;
    faux.setResponses([
      fauxAssistantMessage('', { stopReason: 'error', errorMessage: 'context_length_exceeded' }),
      fauxAssistantMessage('开场摘要。'),
      (context) => {
        retries++;
        expect(context.messages.filter((item) => item.role === 'assistant' && item.stopReason === 'error')).toEqual([]);
        return fauxAssistantMessage('已上菜。');
      },
    ]);
    const done = terminal();
    const { runId } = await submit('上菜');
    expect(await done).toBe('run.completed');
    expect(retries).toBe(1);
    expect(faux.state.callCount).toBe(3);
    expect(services.threads.getRun({ sessionId: 'session', threadId: 'main' }, runId)).toMatchObject({
      usage: services.threads.recordedUsage({ sessionId: 'session', threadId: 'main' }),
      messages: [{ content: '上菜' }, { content: '已上菜。' }],
    });
  });

  it('merges a previous summary with the next old prefix and keeps the second checkpoint on reload', async () => {
    smallBudget();
    opening('旧'.repeat(3300));
    faux.setResponses([fauxAssistantMessage('首日开门。'), fauxAssistantMessage('菜'.repeat(2000))]);
    const first = terminal();
    await submit('掌柜开门');
    expect(await first).toBe('run.completed');
    let summaryInput: unknown;
    faux.setResponses([
      (context) => {
        summaryInput = JSON.parse(String(context.messages[1]?.content));
        return fauxAssistantMessage('首日开门，客人用餐。');
      },
      fauxAssistantMessage('请收好。'),
    ]);
    const second = terminal();
    await submit('结账');
    expect(await second).toBe('run.completed');
    expect(summaryInput).toEqual({
      previousSummary: '首日开门。',
      history: '[User]: 掌柜开门\n\n[Assistant]: ' + '菜'.repeat(2000),
    });
    const last = services.sessions.require('session').tipEntryId!;
    const restored = services.threads.getContextHistory({ sessionId: 'session', threadId: 'main' }, last);
    expect(restored.summary?.payload.summary).toBe('首日开门，客人用餐。');
    expect([...restored.pages].flat().filter((entry) => entry.role === 'user')).toHaveLength(1);
  });

  it('restores a checkpoint inside a run only at and after publication', async () => {
    const permit = services.cache.acquireRun({
      threadId: 'main',
      sessionId: 'session',
      worldId: 'world',
      runId: 'long',
    });
    try {
      const { userEntryId } = services.threads.createRun(permit, '起点', 'definition', [], null);
      const native = fauxAssistantMessage('保留正文');
      services.threads.saveAssistant(permit, {
        id: 'retained',
        parentId: userEntryId,
        message: native,
        status: 'streaming',
      });
      services.threads.saveAssistant(permit, { id: 'retained', message: native, status: 'complete' });
      services.threads.saveCompaction(
        permit,
        {
          id: 'checkpoint',
          parentId: 'retained',
          text: '起点摘要',
          firstKeptEntryId: 'retained',
          tokensBefore: 800,
          coveredThroughEntryId: userEntryId,
        },
        emptyUsage(),
      );
      const before = services.threads.getContextHistory({ sessionId: 'session', threadId: 'main' }, 'retained');
      expect(before.summary).toBeNull();
      expect([...before.pages].flat().map((item) => item.id)).toEqual([userEntryId, 'retained']);
      const after = services.threads.getContextHistory({ sessionId: 'session', threadId: 'main' }, 'checkpoint');
      expect(after.summary?.id).toBe('checkpoint');
      expect([...after.pages].flat().map((item) => item.id)).toEqual(['retained']);
      services.threads.settleRun(permit, null, { usage: emptyUsage() });
      expect(services.threads.getRun({ sessionId: 'session', threadId: 'main' }, 'long').messages).toHaveLength(2);
    } finally {
      services.cache.releaseRun(permit);
    }
  });
});
