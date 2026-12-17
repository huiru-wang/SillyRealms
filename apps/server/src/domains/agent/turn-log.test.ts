import { replayAssistant } from '../../shared/transcript.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createModels,
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
  type TranscriptContext,
} from '@earendil-works/pi-ai';
import { afterEach, expect, it, vi } from 'vitest';
import { createServices } from '../../app/services.js';
import { openDatabase } from '../../infrastructure/database/connection.js';
import { EventHub } from '../../infrastructure/events/event-hub.js';
import { narrativeAgent, worldPublication } from '../../testing/fixtures.js';
import { createContextService } from '../../domains/context/index.js';
import { createRuntime } from '../../domains/threads/index.js';
import { createAgent } from './index.js';
import { TurnLog } from './turn-log.js';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it('prints the exact Pi inputs for a tool call, compaction and continuation alongside the published events', async () => {
  vi.stubEnv('SERVER_DEBUG', 'true');
  const output = vi.spyOn(console, 'info').mockImplementation(() => {});
  const root = mkdtempSync(join(tmpdir(), 'sr-turn-log-'));
  const db = openDatabase(':memory:');
  const services = createServices(db, root);
  const faux = fauxProvider(),
    registry = createModels(),
    model = faux.getModel();
  registry.setProvider(faux.provider);
  const events = new EventHub();
  const narrative = createRuntime({
    ...services,
    events,
    resolveStageCaller: () => {
      throw Error('No binding');
    },
    context: createContextService(services),
    createAgent: () => createAgent(registry, model, async () => 'test-credential'),
  });
  try {
    services.models.create({
      id: 'model',
      name: 'model',
      providerId: model.provider,
      modelId: model.id,
      credentialRef: 'key',
    });
    const definition = narrativeAgent();
    Object.assign(definition.context, { maxContextTokens: 2100, maxOutputTokens: 400 });
    services.agents.register({ ...definition, id: 'definition' });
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
            prompt: 'X'.repeat(6000),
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
    services.sessions.createOpening('session', 'opening', {
      id: 'opening-message',
      parentId: null,
      timestamp: 1,
      payload: { message: replayAssistant('A'.repeat(3600), 1) },
    });

    const requests: TranscriptContext['messages'][] = [];
    const replies = [
      fauxAssistantMessage(fauxToolCall('read_materials', { ids: ['ledger'] }), { stopReason: 'toolUse' }),
      fauxAssistantMessage('开门了。'),
      fauxAssistantMessage('查到了。'),
    ];
    faux.setResponses(
      replies.map((reply) => (context) => {
        requests.push(structuredClone(context.messages));
        return reply;
      }),
    );
    const emitted: string[] = [];
    const done = new Promise<string>((resolve) =>
      events.subscribe('session', ({ event }) => {
        emitted.push(event);
        if (event === 'run.completed' || event === 'run.stopped') resolve(event);
      }),
    );
    const { runId } = await narrative.start({ input: '查账' }, { sessionId: 'session', threadId: 'main' });
    expect(await done).toBe('run.completed');
    const card = output.mock.calls.map(([line]) => String(line)).join('\n');
    expect(card).toContain('╭─ turn ' + runId);
    expect(card).toContain(`session=session  agent=definition  model=${model.provider}/${model.id}`);
    expect(emitted).toContain('run.delta');
    expect(card).not.toContain('run.delta');
    expect(card).not.toContain('test-credential');
    expect([...card.matchAll(/^│ \[((?:run|session)\.[\w.]+)\]/gm)].map((match) => match[1])).toEqual(
      emitted.filter((event) => event !== 'run.delta'),
    );
    const tip = services.sessions.require('session').tipEntryId!;
    const checked = {
      entries: [...services.threads.getContextHistory({ sessionId: 'session', threadId: 'main' }, tip).pages].flat(),
    };
    expect(
      checked.entries.filter((entry) => entry.role === 'user').map((entry) => entry.payload.message),
    ).toContainEqual(expect.objectContaining({ content: '查账' }));
    expect(checked.entries.some((entry) => entry.type === 'message' && entry.role === 'toolResult')).toBe(true);
    expect(new Set(checked.entries.map((entry) => entry.id)).size).toBe(checked.entries.length);
    const inputs = [...card.matchAll(/^│ \[\n([\s\S]*?)\n│ \]$/gm)].map((match) =>
      JSON.parse('[' + match[1]!.replace(/^│ /gm, '') + ']'),
    );
    expect(inputs).toHaveLength(3);
    expect(inputs).toEqual(requests);
    expect(card.indexOf('[run.summarizing]')).toBeLessThan(card.indexOf('[model request] #2  summary'));
    expect(card.indexOf('[model request] #2  summary')).toBeLessThan(card.indexOf('[run.summarized]'));
    expect(card).toContain(`[model request] #2  summary  model=${model.provider}/${model.id}  maxTokens=`);
    expect(card).toMatch(/╰─ \d+ms$/);
  } finally {
    await narrative.shutdown();
    db.close();
    rmSync(root, { recursive: true, force: true });
  }
});

it('keeps overlapping cards contiguous even if a later turn settles first', async () => {
  vi.stubEnv('SERVER_DEBUG', 'true');
  const output = vi.spyOn(console, 'info').mockImplementation(() => {});
  const first = TurnLog.open('first', 'one', 'p')!;
  const second = TurnLog.open('second', 'two', 'p')!;
  const model = { provider: 'test', id: 'summary-model' };
  await Promise.all(
    [first, second].map((card) =>
      card.run(async () => {
        await Promise.resolve();
        TurnLog.current()!.request(model, [], 9);
      }),
    ),
  );
  second.settlementError('STORAGE_UNAVAILABLE');
  expect(output.mock.calls.flat().join('\n')).not.toContain('turn second');
  first.event({
    event: 'run.stopped',
    data: {
      threadId: 'main',
      runId: 'first',
      sessionId: 'one',
      provider: null,
      model: null,
      timestamp: 1,
      savedMessageIds: [],
      tipEntryId: null,
      stop_reason: 'cancelled',
    },
  });
  const cards = output.mock.calls.flat().join('\n').split('╭─ turn ').slice(1);
  expect(cards).toHaveLength(2);
  expect(cards[0]).toMatch(/^first.*\[model request\] #1.*\[run\.stopped\].*cancelled.*╰─ \d+ms\n$/s);
  expect(cards[1]).toMatch(/^second.*\[model request\] #1.*\[settlement\.error\].*STORAGE_UNAVAILABLE.*╰─ \d+ms$/s);
});

it('leaves the card disabled in ordinary mode', () => {
  vi.stubEnv('SERVER_DEBUG', 'false');
  expect(TurnLog.open('id', 'session', 'definition')).toBeUndefined();
});
