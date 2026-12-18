import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { DatabaseSync } from 'node:sqlite';
import {
  createModels,
  fauxProvider,
  fauxToolCall,
  fauxAssistantMessage,
  type TranscriptContext,
} from '@earendil-works/pi-ai';
import * as templates from '../../infrastructure/template-runtime/index.js';
import * as materials from './materials.js';
import { expect, it, vi } from 'vitest';
import { createServices } from '../../app/services.js';
import { openDatabase } from '../../infrastructure/database/connection.js';
import { EventHub } from '../../infrastructure/events/event-hub.js';
import { replayAssistant } from '../../shared/transcript.js';
import { worldPublication } from '../../testing/fixtures.js';
import { createAgent } from '../agent/index.js';
import { createRuntime } from '../threads/index.js';
import { createTurnService } from '../../app/turn.js';

const target = { sessionId: 'session', threadId: 'main' };
const rule = 'RULE_'.repeat(50),
  task = 'TASK_'.repeat(50),
  answer = 'ANSWER_'.repeat(50);
const summary = 'MEMORY_'.repeat(20),
  material = 'MATERIAL_'.repeat(26),
  result = 'RESULT_'.repeat(48);
const prompt = 'Compress the history.';
const summarizing = ({ messages }: TranscriptContext) =>
  messages[0]?.role === 'system' && messages[0].content === prompt;

function store(root: string, fresh: boolean, backlog = false) {
  const db = openDatabase(join(root, 'turns.sqlite'));
  const services = createServices(db, root);
  const provider = fauxProvider({ tokenSize: { min: 1024, max: 1024 } });
  const models = createModels();
  models.setProvider(provider.provider);
  const model = provider.getModel();
  services.agents.register({
    id: 'definition',
    name: 'Test',
    instructions: backlog ? [] : [{ id: 'rule', content: rule }],
    context: { maxContextTokens: 1800, maxOutputTokens: 250, summaryPrompt: prompt },
    tools: backlog ? [] : ['read_materials'],
  });
  if (fresh) {
    services.models.create({
      id: 'model',
      name: 'model',
      providerId: model.provider,
      modelId: model.id,
      credentialRef: 'key',
    });
    services.worlds.create({
      id: 'world',
      name: 'World',
      specVersion: '0.8',
      publication: worldPublication(),
      characters: [{ id: 'player', name: 'Player', user_selectable: true }],
      openings: [{ id: 'opening', name: 'Opening', content: 'Start' }],
      lorebook: {
        entries: [
          { id: 'ledger', title: 'Ledger', prompt: result, load: { mode: 'on_demand', description: 'Book' } },
          { id: 'station', title: 'Station', prompt: material, load: { mode: 'on_mention', keywords: ['station'] } },
        ],
      },
    });
    services.sessions.create({
      id: 'session',
      worldId: 'world',
      userCharacterId: 'player',
      runtimeConfig: { agentId: 'definition', apiModelConfigId: 'model' },
    });
  }
  const events = new EventHub();
  const context = createTurnService(services);
  const runtime = createRuntime({
    ...services,
    events,
    context,
    createAgent: () => createAgent(models, model, async () => 'test'),
    resolveStageCaller: () => {
      throw Error('Unexpected binding');
    },
  });
  function run(input: string, signal?: AbortSignal, cut?: () => void) {
    return new Promise<void>((resolve, reject) => {
      runtime
        .start(
          { input },
          target,
          (name, data) => {
            if (name === 'run.summarized') cut?.();
            if (name === 'run.completed') resolve();
            if (name === 'run.stopped' || name === 'storage.error') reject(new Error(JSON.stringify(data)));
          },
          signal,
        )
        .catch(reject);
    });
  }
  async function close() {
    await runtime.shutdown();
    db.close();
  }
  return { db, services, provider, run, close, runtime, context, events };
}

it('A26 stores only references and diagnostics for 1,000 turns with tools, materials and rolling summaries', async () => {
  const root = mkdtempSync(join(tmpdir(), 'sr-checkpoint-'));
  let app = store(root, true);
  try {
    let bytes = 0,
      largest = 0,
      summaries = 0,
      tools = 0;
    const reply = (context: TranscriptContext) => {
      if (summarizing(context)) {
        summaries++;
        return fauxAssistantMessage(summary);
      }
      const last = context.messages.at(-1);
      if (last?.role === 'user' && String(last.content).includes('lookup')) {
        tools++;
        return fauxAssistantMessage(fauxToolCall('read_materials', { ids: ['ledger'] }), { stopReason: 'toolUse' });
      }
      return fauxAssistantMessage(answer);
    };
    app.provider.setResponses(Array(3100).fill(reply));
    const sql = app.db.prepare(`SELECT r.context_checkpoint_json AS checkpoint, e.run_id=r.id AS matched,
        (c.id IS NULL AND json_extract(r.context_checkpoint_json,'$.compactionId') IS NULL)
        OR (c.type='compaction' AND c.session_id=r.session_id AND c.thread_id=r.thread_id) AS valid
        FROM runs r LEFT JOIN entries e ON e.id=json_extract(r.context_checkpoint_json,'$.throughEntryId')
        LEFT JOIN entries c ON c.id=json_extract(r.context_checkpoint_json,'$.compactionId')
        WHERE r.seq>? ORDER BY r.seq`);
    for (let turn = 1; turn <= 1000; turn++) {
      await app.run(task + ' station ' + turn + (turn % 25 === 0 ? ' lookup' : ''));
      if (turn % 100) continue;
      const rows = sql.all(turn - 100);
      expect(rows).toHaveLength(100);
      for (const row of rows) {
        expect([row.matched, row.valid]).toEqual([1, 1]);
        const text = String(row.checkpoint);
        const cp = JSON.parse(text);
        expect(Object.keys(cp).sort()).toEqual(['compactionId', 'diagnostics', 'throughEntryId']);
        expect(Object.keys(cp.diagnostics).sort()).toEqual([
          'budgetFailure',
          'inputTokens',
          'maxContextTokens',
          'maxOutputTokens',
        ]);
        expect(cp.diagnostics).toMatchObject({
          budgetFailure: null,
          inputTokens: expect.any(Number),
          maxContextTokens: 1800,
          maxOutputTokens: 250,
        });
        expect(text).not.toMatch(/RULE_|TASK_|ANSWER_|MEMORY_|MATERIAL_|RESULT_/);
        bytes += Buffer.byteLength(text);
        largest = Math.max(largest, Buffer.byteLength(text));
      }
      expect(largest).toBeLessThan(320);
      expect(bytes).toBeLessThan(320 * turn);
    }
    expect(tools).toBe(40);
    expect(summaries).toBeGreaterThan(1);
    const { db } = app;
    for (const marker of [task, answer, result, summary, material]) {
      expect(db.prepare('SELECT id FROM entries WHERE instr(payload,?)>0 LIMIT 1').get(marker)).toBeDefined();
    }
    const links = db
      .prepare(
        `SELECT COUNT(*) AS n FROM entries c
       JOIN entries h ON h.id=json_extract(c.ext_data,'$.coveredThroughEntryId')
       JOIN entries k ON k.id=json_extract(c.ext_data,'$.firstKeptEntryId')
       LEFT JOIN entries u ON u.id=json_extract(c.ext_data,'$.retainedInputEntryId')
       WHERE c.type='compaction' AND c.thread_id=h.thread_id AND c.session_id=h.session_id
         AND c.thread_id=k.thread_id AND c.session_id=k.session_id AND h.seq<k.seq AND k.seq<c.seq
         AND k.role IS NOT 'toolResult' AND (json_extract(c.ext_data,'$.retainedInputEntryId') IS NULL
          OR (u.role='user' AND u.run_id=h.run_id AND u.seq<h.seq))`,
      )
      .get();
    expect(links?.n).toBe(summaries);
    expect(
      db
        .prepare(
          `SELECT COUNT(*) n FROM entries t JOIN entries a ON a.id=json_extract(t.ext_data,'$.tool.assistantEntryId')
      WHERE a.role='assistant' AND t.role='toolResult' AND a.run_id=t.run_id AND a.seq<t.seq
        AND json_extract(a.payload,'$.message.content[0].id')=json_extract(t.payload,'$.message.toolCallId')`,
        )
        .get()?.n,
    ).toBe(tools);
    const last = db.prepare("SELECT id FROM entries WHERE type='compaction' ORDER BY seq DESC LIMIT 1").get();
    await app.close();
    app = store(root, false);
    const threads = app.services.threads;
    const restored = threads.getContextHistory(target, threads.tip(target)!);
    expect(restored.summary?.id).toEqual(last?.id);
    const tail = [...restored.pages].flat();
    expect(tail[0]?.id).toBe(restored.summary?.extData.firstKeptEntryId);
    expect(tail.at(-1)?.id).toBe(threads.tip(target));
    let beforeSeq: number | undefined,
      count = 0;
    do {
      const page = threads.listRuns(target, { beforeSeq, limit: 5 });
      count += page.items.length;
      beforeSeq = page.nextSeq ?? undefined;
    } while (beforeSeq);
    expect(count).toBe(1000);
    console.info('A26', { count, largest, bytes, summaries, tools });
  } finally {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  }
}, 120_000);

function seed(db: DatabaseSync, turns: number) {
  const run = db.prepare(`INSERT INTO runs(id,session_id,thread_id,agent_id,status,created_at,finished_at)
    VALUES(?, 'session','main','definition','completed',?,?)`);
  const entry = db.prepare(`INSERT INTO entries
    (id,session_id,thread_id,parent_id,run_id,seq,type,role,timestamp,payload,status,created_at,updated_at)
    VALUES(?,'session','main',?,?,?,'message',?,?,?,'complete',?,?)`);
  db.exec('BEGIN');
  for (let i = 1; i <= turns; i++) {
    run.run('r' + i, i, i);
    for (const n of [2 * i - 1, 2 * i]) {
      const content = 'ROW-' + String(n).padStart(5, '0') + '-' + 'x'.repeat(120);
      const message = n % 2 ? { role: 'user', content, timestamp: n } : replayAssistant(content, n);
      entry.run(
        'e' + n,
        n === 1 ? null : 'e' + (n - 1),
        'r' + i,
        n,
        message.role,
        n,
        JSON.stringify({ message }),
        n,
        n,
      );
    }
  }
  db.prepare("UPDATE threads SET tip_entry_id=? WHERE session_id='session' AND id='main'").run('e' + 2 * turns);
  db.exec('COMMIT');
}

it.each([1000, 10000])(
  'A32 recovers %i turns in bounded pages and resumes on committed summaries',
  async (turns) => {
    for (const early of [false, true]) {
      const root = mkdtempSync(join(tmpdir(), 'sr-backlog-'));
      let app = store(root, true, true);
      try {
        seed(app.db, turns);
        let covered = early ? 100 : 0;
        if (early)
          app.services.threads.appendSummary(target, {
            id: 'early',
            parentId: 'e' + 2 * turns,
            runId: 'r' + turns,
            text: summary,
            tokensBefore: 3000,
            coveredThroughEntryId: 'e100',
            firstKeptEntryId: 'e101',
          });
        const metrics = {
          turns,
          early,
          pages: 0,
          summaries: 0,
          pageRows: 0,
          pageBytes: 0,
          liveRows: 0,
          liveTextBytes: 0,
          heap: 0,
          rss: 0,
        };
        const abort = new AbortController();
        let accepted = covered;
        const install = () => {
          const service = app.services.threads;
          const get = service.getContextHistory.bind(service);
          service.getContextHistory = (ref, tip) => {
            const history = get(ref, tip);
            expect(history.summary?.extData.coveredThroughEntryId).toBe(covered ? 'e' + covered : undefined);
            let read = covered;
            function* pages() {
              for (const page of history.pages) {
                for (const entry of page) {
                  if (entry.seq <= 2 * turns && entry.seq !== ++read) throw Error('Unexpected cursor range');
                }
                metrics.pages++;
                metrics.pageRows = Math.max(metrics.pageRows, page.length);
                metrics.pageBytes = Math.max(metrics.pageBytes, Buffer.byteLength(JSON.stringify(page)));
                // The fixed-width payload means every row fetched and not yet
                // covered contributes exactly 130 bytes of raw conversation.
                metrics.liveRows = Math.max(metrics.liveRows, read - covered);
                metrics.liveTextBytes = Math.max(metrics.liveTextBytes, (read - covered) * 130);
                const { heapUsed, rss } = process.memoryUsage();
                metrics.heap = Math.max(metrics.heap, heapUsed);
                metrics.rss = Math.max(metrics.rss, rss);
                yield page;
              }
            }
            return { ...history, pages: pages() };
          };
          const reply = (context: TranscriptContext) => {
            const serialized = JSON.stringify(context.messages);
            if (covered > 0 && !serialized.includes(summary)) throw Error('Lost previous summary');
            for (const match of serialized.matchAll(/ROW-(\d{5})-/g)) {
              if (Number(match[1]) !== ++accepted) throw Error('Lost, duplicated or reordered history');
            }
            if (!summarizing(context)) return fauxAssistantMessage('done');
            metrics.summaries++;
            return fauxAssistantMessage(summary);
          };
          app.provider.setResponses(Array(turns).fill(reply));
        };
        const commit = () => {
          const row = app.db
            .prepare("SELECT ext_data FROM entries WHERE type='compaction' ORDER BY seq DESC LIMIT 1")
            .get();
          const data = JSON.parse(String(row?.ext_data));
          if (data.coveredThroughEntryId !== 'e' + accepted || data.firstKeptEntryId !== 'e' + (accepted + 1))
            throw Error('Wrong cut');
          if (covered >= accepted) throw Error('No progress');
          covered = accepted;
        };
        install();
        await expect(
          app.run('first', abort.signal, () => {
            commit();
            if (covered >= turns) abort.abort('cancelled');
          }),
        ).rejects.toThrow(/cancelled/);
        expect(covered).toBeGreaterThanOrEqual(turns);
        expect(covered).toBeLessThan(2 * turns);
        await app.close();
        app = store(root, false, true);
        install();
        await app.run('retry', undefined, commit);
        expect(accepted).toBe(2 * turns);
        expect(metrics.pageRows).toBeLessThanOrEqual(64);
        expect(metrics.pageBytes).toBeLessThan(64 * 1024);
        expect(metrics.liveRows).toBeLessThanOrEqual(64 + Math.ceil(1800 / 32) + 1);
        expect(metrics.liveTextBytes).toBeLessThanOrEqual((64 + Math.ceil(1800 / 32) + 1) * 130);
        expect(metrics.pages).toBeGreaterThanOrEqual(Math.ceil((2 * turns - (early ? 100 : 0)) / 64));
        expect(metrics.summaries).toBeGreaterThan(10);
        console.info('A32', metrics);
      } finally {
        await app.close();
        rmSync(root, { recursive: true, force: true });
      }
    }
  },
  120_000,
);

it('A34/A36/A37 prepares once across tool continuation, compaction and retry, persisting only formal calls', async () => {
  const root = mkdtempSync(join(tmpdir(), 'sr-recorder-'));
  const app = store(root, true);
  const { services, context, db, provider } = app;
  try {
    provider.setResponses([fauxAssistantMessage('A'.repeat(3700)), fauxAssistantMessage('B'.repeat(900))]);
    await app.run('station');
    await app.run('more');
    expect(db.prepare("SELECT type FROM entries WHERE type='compaction'").get()).toBeUndefined();
    const current = services.agents.require('definition');
    const resolve = vi.fn(() => ({ note: 'progress' }));
    services.providers.registerProvider({ id: 'notes', resolve });
    services.agents.register({
      ...current,
      id: 'custom',
      instructions: [
        ...current.instructions,
        { id: 'extra', content: '<%- note %>' },
        { id: 'off', enabled: false, content: 'not rendered' },
      ],
    });
    const input = 'station ' + 'Z'.repeat(1300);
    const initial = db.prepare('SELECT total_changes() AS count').get();
    const event = vi.spyOn(app.events, 'publish');
    const readState = vi.spyOn(services.state, 'getViews');
    const tools = vi.spyOn(services.agents,'prepareTools');
    const prepare = vi.spyOn(context, 'prepareTurn');
    const accept = vi.spyOn(services.threads, 'createRun');
    const render = vi.spyOn(templates, 'renderTemplates');
    const match = vi.spyOn(materials, 'loadMatchedMaterials');
    const composeOriginal = context.buildMessages;
    const build = vi.spyOn(context, 'buildMessages');
    const next = vi.fn();
    // Instrument the closure returned by Context, keeping model calls real.
    build.mockImplementation(async (...args) => {
      const built = await composeOriginal(...args);
      return {
        ...built,
        prepareNext: (...batch) => {
          next(batch[0].length, batch[1]);
          return built.prepareNext(...batch);
        },
      };
    });
    const requests: string[][] = [];
    for (const formal of [false, true]) {
      vi.clearAllMocks();
      let step = 0,
        cuts = 0;
      const calls: string[] = [];
      requests.push(calls);
      const respond = (context: TranscriptContext) => {
        if (summarizing(context)) {
          cuts++;
          return fauxAssistantMessage(summary);
        }
        calls.push(
          JSON.stringify(
            context.messages.map((m) => [
              m.role,
              typeof m.content === 'string'
                ? m.content
                : m.content.map((item) => (item.type === 'text' ? item.text : item.type)),
            ]),
          ),
        );
        step++;
        if (step === 1)
          return fauxAssistantMessage(fauxToolCall('read_materials', { ids: ['ledger'] }), { stopReason: 'toolUse' });
        if (step === 2)
          return fauxAssistantMessage('', { stopReason: 'error', errorMessage: 'context_length_exceeded' });
        return fauxAssistantMessage('ok');
      };
      provider.setResponses(Array(8).fill(respond));
      if (formal) {
        await new Promise<void>((resolve, reject) => {
          app.runtime
            .start({ agentId: 'custom', input }, target, (name, data) => {
              if (name === 'run.completed') resolve();
              if (name === 'run.stopped') reject(Error(JSON.stringify(data)));
            })
            .catch(reject);
        });
        expect(accept).toHaveBeenCalledOnce();
        expect(prepare.mock.invocationCallOrder[0]!).toBeLessThan(accept.mock.invocationCallOrder[0]!);
        expect(accept.mock.invocationCallOrder[0]!).toBeLessThan(build.mock.invocationCallOrder[0]!);
      } else {
        const result = await app.runtime.execute({ agentId: 'custom', input, ...target });
        expect(result.text).toBe('ok');
        expect(result.usage.totalTokens).toBeGreaterThan(1500);
        expect(db.prepare('SELECT total_changes() AS count').get()).toEqual(initial);
        expect(event).not.toHaveBeenCalled();
        expect(accept).not.toHaveBeenCalled();
      }
      expect(calls).toHaveLength(3);
      expect(calls[1]).toContain(result);
      expect(calls[2]).toContain(result);
      expect(calls.join('')).not.toContain(material);
      expect(cuts).toBeGreaterThanOrEqual(2);
      expect(readState).toHaveBeenCalledOnce();
      expect(tools).toHaveBeenCalledOnce();
      expect(prepare).toHaveBeenCalledOnce();
      expect(build).toHaveBeenCalledOnce();
      expect(resolve).toHaveBeenCalledOnce();
      expect(match).toHaveBeenCalledOnce();
      expect(
        render.mock.calls
          .filter(([input]) => input.scope === 'isolated')
          .flatMap(([input]) => input.nodes.map((node) => node.id)),
      ).toEqual(['rule', 'extra']);
      expect(next.mock.calls).toEqual([
        [2, false],
        [0, true],
      ]);
      expect(db.prepare("SELECT COUNT(*) n FROM entries WHERE type='material'").get()?.n).toBe(1);
    }
    expect(requests[0]).toEqual(requests[1]);
    provider.setResponses([fauxAssistantMessage('done')]);
    await app.run('station');
    expect(db.prepare("SELECT COUNT(*) n FROM entries WHERE type='material'").get()?.n).toBe(2);
  } finally {
    vi.restoreAllMocks();
    await app.close();
    rmSync(root, { recursive: true, force: true });
  }
});

it('A31 reuses a committed summary after a failed body and database restart', async () => {
  const root = mkdtempSync(join(tmpdir(), 'sr-summary-restart-'));
  let app = store(root, true);
  try {
    app.provider.setResponses([
      fauxAssistantMessage('origin '.repeat(1200)),
      fauxAssistantMessage(summary),
      fauxAssistantMessage('', { stopReason: 'error', errorMessage: 'model unavailable' }),
    ]);
    await app.run('old');
    const before = app.services.threads.recordedUsage(target);
    await expect(app.run('accepted before failure')).rejects.toThrow(/provider_error/);
    const settled = app.services.threads.recordedUsage(target);
    expect(settled.totalTokens).toBeGreaterThan(before.totalTokens);
    const latest = app.services.threads.getContextHistory(target, app.services.threads.tip(target)!);
    expect(latest.summary?.payload.summary).toBe(summary);
    const priorId = latest.summary!.id;
    await app.close();
    app = store(root, false);
    const threads = app.services.threads;
    expect(threads.recordedUsage(target)).toEqual(settled);
    expect(threads.getContextHistory(target, threads.tip(target)!).summary?.id).toBe(priorId);
    let request = '';
    app.provider.setResponses([
      (ctx) => {
        request = JSON.stringify(ctx.messages);
        return fauxAssistantMessage('resumed');
      },
    ]);
    await app.run('resume');
    expect(app.provider.state.callCount).toBe(1);
    expect(request).toContain(summary);
    expect(request).toContain('accepted before failure');
    expect(request).not.toContain('origin origin');
    expect(threads.getContextHistory(target, threads.tip(target)!).summary?.id).toBe(priorId);
  } finally {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  }
});

it('A31 keeps the same summary on cancellation and on recovery from the pre-settlement database image', async () => {
  const root = mkdtempSync(join(tmpdir(), 'sr-summary-cancel-'));
  const interrupted = mkdtempSync(join(tmpdir(), 'sr-summary-interrupt-'));
  const app = store(root, true);
  try {
    const controller = new AbortController();
    app.provider.setResponses([fauxAssistantMessage('origin '.repeat(1200)), fauxAssistantMessage(summary)]);
    await app.run('old');
    const previous = app.services.threads.recordedUsage(target);
    await expect(
      app.run('accepted before cancellation', controller.signal, () => {
        // Capture the committed database at the exact point where a process could exit.
        app.db.prepare('VACUUM INTO ?').run(join(interrupted, 'turns.sqlite'));
        controller.abort('cancelled');
      }),
    ).rejects.toThrow(/cancelled/);
    const id = app.services.threads.getContextHistory(target, app.services.threads.tip(target)!).summary!.id;
    const committed = app.services.threads.recordedUsage(target);
    expect(committed.totalTokens).toBeGreaterThan(previous.totalTokens);
    for (const path of [root, interrupted]) {
      const restored = store(path, false);
      try {
        const { threads } = restored.services;
        const last = threads.listRuns(target).items[0]!;
        expect(last.status).toBe(path === root ? 'stopped' : 'running');
        threads.recoverInterruptedRuns();
        threads.recoverInterruptedRuns();
        expect(threads.recordedUsage(target).totalTokens).toBe(committed.totalTokens);
        expect(threads.getContextHistory(target, threads.tip(target)!).summary?.id).toBe(id);
        let transcript = '';
        restored.provider.setResponses([
          (ctx) => {
            transcript = JSON.stringify(ctx.messages);
            return fauxAssistantMessage('finished');
          },
        ]);
        await restored.run('resume');
        expect(transcript).toContain(summary);
        expect(transcript).toContain('accepted before cancellation');
        expect(transcript).not.toContain('origin origin');
        expect(restored.provider.state.callCount).toBe(1);
      } finally {
        await restored.close();
      }
    }
  } finally {
    await app.close();
    for (const path of [root, interrupted]) rmSync(path, { recursive: true, force: true });
  }
});
