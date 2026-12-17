import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store, Memory, createAgentRuntime } from '../dist/agent/index.js'
import { Views } from '../dist/app/views.js'
import { SQLite } from '../dist/infrastructure/sqlite.js'
import { answer, localBinding, menu, localConfig, lookup } from '../dist/infrastructure/local.js'
import { zero } from '../dist/agent/usage.js'

function file(t) {
  const dir = mkdtempSync(join(tmpdir(), 'sr-window-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return join(dir, 'v2.sqlite')
}
const definition = {
  ...menu,
  tools: [],
  nodes: [{ id: 'summary', type: 'summary' }, { id: 'past', type: 'history' }, menu.nodes[2]],
  contextStrategy: { compression: 'rolling_summary', summaryPrompt: 'summarize', maxInputTokens: 100 },
}
function fixture(store, override = {}) {
  const traces = [],
    summaries = []
  const binding = localBinding(0, async (ctx, signal) => {
    const a = answer(ctx)
    if (ctx.messages[0].content === 'summarize') {
      summaries.push(JSON.parse(ctx.messages.at(-1).content))
      return override.summary
        ? override.summary(a, signal)
        : {
            ...a,
            content: [{ type: 'text', text: 'merged-' + summaries.length }],
            usage: { ...zero(), totalTokens: 7 },
          }
    }
    traces.push(ctx.messages)
    return override.respond?.(ctx, a) ?? a
  })
  const runtime = createAgentRuntime({
    store,
    tools: [lookup()],
    limits: override.limits,
    resolve: async () => ({
      ...binding,
      count: override.count ?? ((ms) => ms.filter((m) => m.role === 'assistant').length * 80 + 10),
    }),
  })
  const submit = (threadId, input, agent = definition) =>
    runtime.run({ threadId, input, definition: agent, modelConfigId: 'local' })
  return { submit, runtime, traces, summaries }
}

for (const kind of ['memory', 'sqlite']) {
  test(
    kind +
      ' rolls only new messages into the previous summary, settles once and forks from the selected head',
    async (t) => {
      const path = file(t)
      let store = new Store(kind === 'memory' ? new Memory() : new SQLite(path))
      t.after(() => store.db.close())
      store.save('model_configs', localConfig)
      const { id } = store.createThread()
      const first = fixture(store)
      const a = await first.submit(id, 'A')
      const b = await first.submit(id, 'B')
      assert.equal(b.status, 'completed', b.error)
      assert.equal(b.usage.totalTokens, 17)
      assert.equal(b.usageStatus, 'complete')
      assert.equal(first.summaries[0].history[0].text, 'A')
      const checkpoint = store.record(b.runId).entries.find((e) => e.type === 'compaction')
      assert.equal(checkpoint.summary, 'merged-1')
      assert.equal(checkpoint.firstKeptEntryId, store.record(b.runId).entries[0].id)
      if (kind === 'sqlite') {
        store.db.close()
        store = new Store(new SQLite(path))
      }
      const next = fixture(store)
      const c = await next.submit(id, 'C')
      assert.equal(c.status, 'completed', c.error)
      assert.equal(next.summaries[0].previousSummary, 'merged-1')
      assert.deepEqual(
        next.summaries[0].history.map((m) => m.role),
        ['user', 'assistant'],
      )
      assert.equal(next.summaries[0].history[0].text, 'B')
      assert.deepEqual(
        next.traces[0].map((m) => m.content),
        ['merged-1', 'C'],
      )
      assert.equal(new Views(store).view(id, 10).totals.usage.totalTokens, 44)
      const read = store.db.messages
      store.db.messages = () => assert.fail('summary-only must not load the transcript')
      const only = await next.submit(id, 'summary only', {
        ...definition,
        nodes: [definition.nodes[0], definition.nodes[2]],
      })
      store.db.messages = read
      assert.equal(only.status, 'completed', only.error)
      assert.deepEqual(
        next.traces.at(-1).map((m) => m.content),
        ['merged-1', 'summary only'],
      )
      store.move(id, only.runId, a.runId)
      await next.submit(id, 'fork')
      assert.equal(next.summaries[1].previousSummary, '')
      assert.equal(next.summaries[1].history[0].text, 'A')
      assert.equal(store.history(id, c.runId).length, 3)
    },
  )
}

test('persistent trim floor excludes old rows before decoding, including after a turn without trimming', async (t) => {
  const path = file(t)
  let store = new Store(new SQLite(path))
  t.after(() => store.db.close())
  store.save('model_configs', localConfig)
  const { id } = store.createThread()
  let cost = 50
  const agent = { ...definition, contextStrategy: { compression: 'trim', maxInputTokens: 100 } }
  const count = (ms) => 10 + cost * ms.filter((m) => m.role === 'assistant').length
  const { submit } = fixture(store, { count })
  const a = await submit(id, 'large secret from old question', agent)
  const b = await submit(id, 'B', agent)
  const c = await submit(id, 'C', agent)
  const floor = store.record(b.runId).entries[0].id
  assert.equal(store.require('runs', c.runId).window.firstKeptEntryId, floor)
  assert.doesNotMatch(JSON.stringify(store.require('runs', c.runId).snapshot), /large secret/)
  cost = 10
  const d = await submit(id, 'D', agent)
  assert.equal(store.require('runs', d.runId).window.firstKeptEntryId, floor)
  store.db.close()
  store = new Store(new SQLite(path))
  const read = store.db.messages.bind(store.db),
    calls = []
  store.db.messages = (ids, f) => {
    calls.push({ ids, f })
    return read(ids, f)
  }
  const next = fixture(store, { count })
  const e = await next.submit(id, 'E', agent)
  assert.equal(e.status, 'completed', e.error)
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0].ids, [b.runId, c.runId, d.runId])
  assert.equal(calls[0].f.runId, b.runId)
  assert.equal(calls[0].f.seq, 1)
  assert.doesNotMatch(JSON.stringify(next.traces[0]), /large secret/)
  const changed = { ...agent, contextStrategy: { ...agent.contextStrategy, maxInputTokens: 200 } }
  await next.submit(id, 'F', changed)
  assert.equal(calls[1].ids[0], a.runId)
  assert.match(JSON.stringify(next.traces[1]), /large secret/)
  assert.equal(store.history(id).length, 6)
  const noHistory = { ...agent, nodes: [menu.nodes[2]] }
  await next.submit(id, 'G', noHistory)
  assert.equal(calls.length, 2)
})

test('SQLite long thread: one page of entries, constant query count, projected meters and stable keyset', (t) => {
  const db = new SQLite(file(t)),
    store = new Store(db),
    views = new Views(store)
  t.after(() => db.close())
  const thread = store.createThread()
  const usage = { ...zero(), totalTokens: 1 }
  function seed(i) {
    const id = 'r' + i
    const run = {
      id,
      threadId: thread.id,
      status: 'completed',
      previousRunId: thread.headRunId,
      createdAt: 1,
      input: 'q' + i,
      agentId: 'a',
      modelConfigId: 'local',
      data: {},
      usage,
      snapshot: { blob: 'x'.repeat(1024) },
    }
    db.write('runs', run)
    db.write('entries', {
      id: 'e' + i,
      runId: id,
      type: 'message',
      seq: 1,
      message: { role: 'user', content: run.input },
    })
    store.emit(run, 'text.delta', { text: 'do not replay' })
    store.emit(run, 'run.completed', { usageStatus: 'complete' })
    thread.headRunId = id
    db.write('threads', thread)
  }
  store.transaction(() => {
    for (let i = 1; i <= 1000; i++) seed(i)
  })
  const queries = [],
    decoded = []
  const prepare = db.db.prepare.bind(db.db),
    decode = db.decode.bind(db)
  db.db.prepare = (sql) => {
    queries.push(sql)
    return prepare(sql)
  }
  db.decode = (table, row) => {
    const value = decode(table, row)
    decoded.push([table, value])
    return value
  }
  const h = views.history(thread.id, null, 10)
  assert.equal(queries.length, 5)
  assert.equal(queries.filter((q) => q.includes('JOIN entries')).length, 1)
  assert.equal(decoded.filter(([k]) => k === 'entries').length, 10)
  assert.equal(decoded.filter(([k]) => k === 'runs').length, 0)
  assert.ok(!decoded.some(([, v]) => v.type === 'text.delta'))
  assert.equal(h.runs[0].input, 'q991')
  assert.equal(h.runs.at(-1).input, 'q1000')
  assert.equal(views.history(thread.id, h.nextCursor, 10).runs.at(-1).input, 'q990')
  queries.length = 0
  const first = views.runPage(thread.id, null, 4)
  assert.equal(queries.length, 1)
  assert.match(queries[0], /ORDER BY rowid DESC LIMIT/)
  assert.equal(first.items[0].id, 'r1000')
  store.transaction(() => seed(1001))
  const second = views.runPage(thread.id, first.nextCursor, 4)
  assert.equal(second.items[0].id, 'r996')
  assert.throws(() => views.runPage(null, first.nextCursor, 4), /cursor_scope/)
  queries.length = 0
  decoded.length = 0
  assert.equal(views.view(thread.id, 10).totals.usage.totalTokens, 1001)
  assert.equal(decoded.filter(([k]) => k === 'entries').length, 10)
  assert.equal(decoded.filter(([k]) => k === 'runs').length, 0)
  const meter = queries.find((q) => q.includes('settled_usage'))
  const plan = prepare('EXPLAIN QUERY PLAN ' + meter)
    .all(thread.id)
    .map((r) => r.detail)
    .join(' ')
  assert.match(plan, /settled_usage/)
  assert.match(plan, /terminal_usage/)
  const ops = prepare('EXPLAIN ' + meter).all(thread.id)
  assert.ok(!ops.some((op) => op.opcode === 'Function' && /json/.test(op.p4)))
})

test('tool continuation can trim a closed exchange while retaining input and newest paired result on restart', async (t) => {
  const path = file(t)
  let store = new Store(new SQLite(path))
  t.after(() => store.db.close())
  store.save('model_configs', localConfig)
  const { id } = store.createThread()
  let cost = 60
  const count = (ms) => 10 + cost * ms.filter((m) => m.role === 'toolResult').length
  const agent = { ...definition, tools: ['lookup'] }
  // The scripted demo normally asks until two raw results are present. Here
  // one is in the summary, so the model acknowledges the combined evidence.
  const app = fixture(store, {
    count,
    respond: (ctx, a) =>
      ctx.messages.some((m) => m.content === 'merged-1')
        ? {
            ...a,
            stopReason: 'stop',
            content: [{ type: 'text', text: '已核对两次' }],
            usage: { ...zero(), totalTokens: 200 },
          }
        : a,
  })
  const r = await app.submit(id, '列车行程', agent)
  assert.equal(r.status, 'completed', r.error)
  assert.equal(r.usage.totalTokens, 467)
  const { entries, run } = store.record(r.runId)
  const calls = entries.filter((e) => e.message?.role === 'assistant')
  assert.equal(run.window.firstKeptEntryId, calls[1].id)
  assert.equal(run.window.retainedInputEntryId, entries[0].id)
  assert.deepEqual(
    app.summaries[0].history.map((m) => m.role),
    ['assistant', 'toolResult'],
  )
  assert.doesNotMatch(JSON.stringify(app.summaries), /lookup-internal/)
  store.db.close()
  store = new Store(new SQLite(path))
  cost = 1
  const next = fixture(store, { count })
  await next.submit(id, '继续', agent)
  const trace = next.traces[0]
  assert.equal(trace.filter((m) => m.content === '列车行程').length, 1)
  const results = trace.filter((m) => m.role === 'toolResult')
  assert.equal(results.length, 1)
  assert.equal(results[0].toolCallId, calls[1].message.content[0].id)
  assert.equal(new Views(store).history(id, null, 10).runs[0].toolCalls.length, 2)
})

test('failed or cancelled summary cannot advance head, failed model usage is settled', async (t) => {
  const store = new Store(new SQLite(file(t)))
  t.after(() => store.db.close())
  store.save('model_configs', localConfig)
  const { id } = store.createThread()
  const app = fixture(store, { summary: (a) => ({ ...a, stopReason: 'length' }) })
  const a = await app.submit(id, 'A')
  const b = await app.submit(id, 'B')
  assert.equal(b.status, 'failed')
  assert.equal(b.usage.totalTokens, 10)
  assert.equal(b.error, 'summary_failed')
  assert.equal(store.require('threads', id).headRunId, a.runId)
  const next = fixture(store, {
    summary: async (_, signal) => {
      await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }))
      throw Error('cancelled')
    },
  })
  const off = store.subscribe((e) => {
    if (e.type === 'summary.started') void next.runtime.cancel(e.runId)
  })
  const c = await next.submit(id, 'C')
  off()
  assert.equal(c.status, 'cancelled')
  assert.equal(c.usageStatus, 'unknown')
  assert.equal(store.require('threads', id).headRunId, a.runId)
  const limited = fixture(store, { limits: { turns: 1 } })
  const d = await limited.submit(id, 'D')
  assert.equal(d.error, 'limit_exceeded')
  assert.equal(limited.summaries.length, 0)
})

test('summary batches obey the same input and total limits and exclude private thinking', async (t) => {
  const store = new Store(new SQLite(file(t)))
  t.after(() => store.db.close())
  store.save('model_configs', localConfig)
  const { id } = store.createThread()
  const count = (ms) =>
    ms[0].content === 'summarize'
      ? JSON.parse(ms.at(-1).content).history.length * 60
      : 10 + ms.filter((m) => m.role === 'assistant').length * 80
  const app = fixture(store, {
    count,
    respond: (_, a) => ({
      ...a,
      content: [
        { type: 'thinking', thinking: 'hidden', thinkingSignature: 'signature', redacted: true },
        { type: 'text', text: 'visible' },
      ],
    }),
  })
  await app.submit(id, 'A')
  const b = await app.submit(id, 'B')
  assert.equal(b.status, 'completed', b.error)
  assert.equal(b.usage.totalTokens, 24)
  assert.equal(app.summaries.length, 2)
  assert.equal(app.summaries[1].previousSummary, 'merged-1')
  assert.doesNotMatch(JSON.stringify(app.summaries), /hidden|signature/)
  const capped = fixture(store, { count, limits: { maxTotal: 115 } })
  const c = await capped.submit(id, 'C')
  assert.equal(c.error, 'token_limit')
  assert.equal(c.usage.totalTokens, 7)
  assert.equal(capped.summaries.length, 1)
  assert.equal(capped.traces.length, 0)
  assert.equal(store.require('threads', id).headRunId, b.runId)
})

test('history-only agent can trim older runs without a mandatory input or losing the latest turn', async () => {
  const store = new Store()
  store.save('model_configs', localConfig)
  const { id } = store.createThread()
  const { submit, traces } = fixture(store)
  const agent = { ...definition, contextStrategy: { compression: 'trim', maxInputTokens: 100 } }
  await submit(id, 'A', agent)
  await submit(id, 'B', agent)
  const c = await submit(id, undefined, { ...agent, nodes: [{ type: 'history', id: 'past' }] })
  assert.equal(c.status, 'completed', c.error)
  assert.equal(traces.at(-1)[0].content, 'B')
  assert.equal(traces.at(-1).length, 2)
})
