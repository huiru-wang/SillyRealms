import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Store, Memory } from '../dist/agent/store.js'
import { SQLite } from '../dist/infrastructure/sqlite.js'
import { createAgentRuntime } from '../dist/agent/runtime.js'
import { aggregateUsage, zero, settle } from '../dist/agent/usage.js'
import { lookup, localBinding, answer, menu, localConfig } from '../dist/infrastructure/local.js'
import { demo } from '../dist/app/demo.js'
import { admit } from '../dist/agent/lifecycle.js'

const request = { agentId: 'menu', modelConfigId: 'local', input: '看看菜单' }
function setup(store = new Store(), extra = {}) {
  const sent = []
  const runtime = createAgentRuntime({
    store,
    agents: [menu],
    models: [localConfig],
    tools: [lookup()],
    async resolve() {
      const b = localBinding()
      return {
        ...b,
        stream(m, c, o) {
          sent.push({ m, c, o })
          return b.stream(m, c, o)
        },
      }
    },
    ...extra,
  })
  return { store, runtime, sent }
}
function temp(t) {
  const dir = mkdtempSync(join(tmpdir(), 'sr-agent-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('memory demo starts outside workspace without creating files', (t) => {
  const cwd = temp(t)
  const p = spawnSync(
    process.execPath,
    [fileURLToPath(new URL('../dist/memory-demo.js', import.meta.url))],
    { timeout: 10000, cwd, encoding: 'utf8' },
  )
  assert.equal(p.status, 0, p.stderr)
  assert.equal(p.signal, null)
  assert.equal(p.stderr, '')
  assert.deepEqual(JSON.parse(p.stdout).tokens, [330, 45, 10])
  assert.deepEqual(readdirSync(cwd), [])
})
for (const driver of ['memory', 'sqlite']) {
  const db = (t) => (driver === 'memory' ? new Memory() : new SQLite(join(temp(t), 'test.db')))
  test(driver + ' Pi transcript and independent work', async (t) => {
    const store = new Store(db(t))
    const r = await demo(store)
    assert.deepEqual(
      { ...r, threadId: null },
      {
        threadId: null,
        calls: 1,
        requests: 4,
        answers: ['牛肉面 20 元', '40 元。', '好。'],
        tokens: [330, 45, 10],
        entries: 8,
        history: 6,
      },
    )
    const history = store.history(r.threadId)
    assert.deepEqual(
      history[0].entries.map((e) => e.message.role),
      ['user', 'assistant', 'toolResult', 'assistant'],
    )
    assert.equal(history[0].entries[1].message.content[0].id, history[0].entries[2].message.toolCallId)
    assert.equal(history[1].run.previousRunId, history[0].run.id)
    store.db.close()
  })
  test(driver + ' busy thread, tool pause, post-commit cancel, active history and resubmit', async (t) => {
    const store = new Store(db(t))
    const { runtime, sent } = setup(store, { tools: [lookup(10000)] })
    const thread = await runtime.threads.create()
    const q = { ...request, threadId: thread.id }
    const notices = []
    runtime.subscribe(() => {
      throw Error('ignored')
    })
    runtime.subscribe((e) => {
      notices.push(e)
      if (e.type === 'tool.started') void runtime.cancel(e.runId)
    })
    const work = runtime.run(q)
    assert.deepEqual(store.history(thread.id), [])
    await assert.rejects(runtime.run(q), /thread_busy/)
    const r = await work
    assert.equal(r.status, 'cancelled')
    assert.equal(r.usage.totalTokens, 130)
    assert.equal(sent.length, 1)
    assert.equal(await runtime.cancel(r.runId), 'cancelled')
    assert.equal(notices.at(-1).type, 'run.cancelled')
    assert.equal(store.history(thread.id).length, 0)
    assert.equal((await runtime.run({ ...q, input: '简答' })).status, 'completed')
    store.db.close()
  })
  test(driver + ' branch and receipt are stable after edits', async (t) => {
    const store = new Store(db(t))
    const { runtime, sent } = setup(store)
    const thread = store.createThread()
    const q = {
      ...request,
      threadId: thread.id,
      submission: { requestId: 'q', digest: 'D', expectedHead: null },
    }
    const [r1, r1b] = await Promise.all([runtime.run(q), runtime.run(q)])
    assert.equal(r1.runId, r1b.runId)
    assert.equal(sent.length, 2)
    assert.equal(sent[1].c.messages.at(-1).details, undefined)
    const r2 = await runtime.run({ ...request, threadId: thread.id, input: '两份多少钱' })
    const r3 = await runtime.run({ ...request, threadId: thread.id, input: '继续' })
    const r4 = await runtime.run({
      agentId: 'menu',
      threadId: thread.id,
      modelConfigId: 'local',
      submission: {
        requestId: 'q4',
        digest: '4',
        expectedHead: r3.runId,
        regenerateFrom: r2.runId,
      },
    })
    assert.deepEqual(
      store.history(thread.id).map((h) => h.run.id),
      [r1.runId, r4.runId],
    )
    assert.equal(store.history(thread.id, r3.runId).length, 3)
    assert.throws(() => store.move(thread.id, r2.runId, null), /head_conflict/)
    store.updateData(r4.runId, 'a', { v: 1 })
    store.updateData(r4.runId, 'b', { v: 2 })
    assert.deepEqual(store.record(r4.runId).run.data, { a: { v: 1 }, b: { v: 2 } })
    store.save('agent_definitions', menu, 1, true)
    assert.deepEqual(await runtime.run(q), r1)
    await assert.rejects(
      runtime.run({ ...q, submission: { ...q.submission, digest: 'changed' } }),
      /request_conflict/,
    )
    assert.equal(store.db.list('runs').length, 4)
    store.db.close()
  })
}
test('validate inputs and preserve zero temperature and off', async () => {
  const { runtime, sent } = setup(undefined, {
    models: [{ ...localConfig, config: { temperature: 0, thinkingLevel: 'off', maxOutputTokens: 256 } }],
  })
  for (const invalid of [
    { temperature: 2 },
    { context: 'session' },
    { definition: menu },
    { messages: [{ role: 'toolResult', content: 'x' }] },
    { input: 22 },
    { modelConfigId: 'absent' },
    { agentId: 'missing' },
  ])
    await assert.rejects(runtime.run({ ...request, ...invalid }))
  await runtime.run(request)
  assert.equal(sent.length, 2)
  for (const { o } of sent) {
    assert.equal(o.temperature, 0)
    assert.equal(o.reasoning, undefined)
    assert.equal(o.maxTokens, 256)
  }
})
test('zero history reads without node, repeated nodes do not duplicate entries', async () => {
  const { store, runtime, sent } = setup()
  const t = store.createThread()
  store.history = () => assert.fail('implicit history')
  const result = await runtime.run({
    definition: {
      ...menu,
      nodes: [
        { type: 'messages', id: 'a' },
        { type: 'input', id: 'b' },
        { type: 'input', id: 'c' },
      ],
    },
    input: '请回答',
    messages: [{ role: 'assistant', content: 'sample' }],
    threadId: t.id,
    modelConfigId: 'local',
  })
  assert.equal(result.status, 'completed')
  assert.deepEqual(
    sent[0].c.messages.map((m) => m.role),
    ['system', 'assistant', 'user', 'user'],
  )
  assert.equal(store.record(result.runId).entries.length, 2)
})
test('per-request tool targets and duplicate identifiers', async () => {
  const tool = lookup()
  const seen = []
  const { runtime, store } = setup(undefined, {
    tools: [
      {
        ...tool,
        async execute(args, s) {
          seen.push(s.threadId)
          return tool.execute(args, s)
        },
      },
    ],
  })
  const ids = [store.createThread().id, store.createThread().id]
  await Promise.all(ids.map((threadId) => runtime.run({ ...request, threadId })))
  assert.deepEqual(seen.sort(), ids.sort())
  const bad = setup(undefined, {
    async resolve() {
      return localBinding(0, async (ctx) => {
        const m = answer(ctx)
        m.content.push(m.content[0])
        return m
      })
    },
    tools: [
      {
        ...tool,
        async execute() {
          seen.push('bad')
        },
      },
    ],
  })
  assert.equal((await bad.runtime.run(request)).status, 'failed')
  assert.equal(seen.length, 2)
})
test('budget and unknown usage never claim a free response', async () => {
  const { runtime } = setup(undefined, { limits: { turns: 1 } })
  assert.equal((await runtime.run(request)).error, 'limit_exceeded')
  for (const after of [0, 1]) {
    let n = 0
    const { runtime } = setup(undefined, {
      async resolve() {
        const b = localBinding()
        return {
          ...b,
          stream(...args) {
            if (n++ === after) throw Error('secret')
            return b.stream(...args)
          },
        }
      },
    })
    const r = await runtime.run(request)
    assert.equal(r.usageStatus, after ? 'partial' : 'unknown')
    assert.equal(r.usage?.totalTokens, after ? 130 : undefined)
    assert.doesNotMatch(JSON.stringify(r), /secret/)
  }
  const fail = setup(undefined, {
    async resolve() {
      throw Error('no credentials')
    },
  })
  assert.equal((await fail.runtime.run(request)).usage.totalTokens, 0)
})
test('cache and reasoning are subsets and tool usage counts once', () => {
  const a = {
    ...zero(),
    input: 60,
    output: 15,
    cacheRead: 80,
    cacheWrite: 5,
    cacheWrite1h: 2,
    reasoning: 5,
    totalTokens: 160,
  }
  a.cost.total = 0.1
  a.cost.totalFromProvider = true
  const b = { ...a, totalTokens: 161, cost: { ...zero().cost, total: 0.05 } }
  const u = aggregateUsage([a, b])
  assert.equal(u.totalTokens, 321)
  assert.equal(u.reasoning, 10)
  assert.equal(u.cacheWrite1h, 4)
  assert.equal(u.cost.totalFromProvider, false)
  assert.ok(Math.abs(u.cost.total - 0.15) < 1e-10)
  const facts = [150, 10, 160].map((totalTokens, i) => ({
    id: i,
    type: 'message',
    message: { role: i === 1 ? 'toolResult' : 'assistant', usage: { ...zero(), totalTokens } },
  }))
  assert.equal(settle([...facts, ...facts], 2).usage.totalTokens, 320)
})
test('SQLite reopening settles interrupted calls exactly once and rejects concurrent writers', async (t) => {
  const file = join(temp(t), 'runs.sqlite')
  const store = new Store(new SQLite(file))
  setup(store)
  const { run } = admit(store, request)
  store.emit(run, 'model.started')
  assert.throws(() => new SQLite(file))
  store.db.close()
  for (let i = 0; i < 2; i++) {
    const reopened = new Store(new SQLite(file))
    createAgentRuntime({ store: reopened, resolve: async () => assert.fail() })
    assert.equal(reopened.record(run.id).usageStatus, 'unknown')
    assert.equal(reopened.db.list('events').filter((e) => e.type === 'run.failed').length, 1)
    reopened.db.close()
  }
})

test('partial extraction checkpoint survives SQLite reopen without inserting old questions twice', async (t) => {
  const path = join(temp(t), 'extract.sqlite')
  const agent = {
    ...menu,
    tools: [],
    nodes: [{ type: 'summary', id: 'summary' }, ...menu.nodes],
    contextStrategy: { compression: 'extract', excerptTokens: 128, maxInputTokens: 100 },
  }
  const store = new Store(new SQLite(path))
  const { runtime } = setup(store, {
    agents: [agent],
    resolve: async () => ({
      ...localBinding(),
      count: (ms) => ms.filter((m) => m.role === 'assistant').length * 80 + 15,
    }),
  })
  const { id: threadId } = store.createThread()
  const ids = []
  for (const input of ['A', 'B', 'C']) ids.push((await runtime.run({ ...request, threadId, input })).runId)
  const cp = store.record(ids[2]).entries.find((e) => e.type === 'compaction')
  assert.equal(cp.firstKeptEntryId, store.record(ids[1]).entries[0].id)
  store.db.close()
  const restored = new Store(new SQLite(path))
  t.after(() => restored.db.close())
  const traces = []
  const next = createAgentRuntime({
    store: restored,
    resolve: async () => ({
      ...localBinding(0, async (ctx) => {
        traces.push(ctx)
        return answer(ctx)
      }),
      count: () => 90,
    }),
  })
  const final = await next.run({ ...request, threadId, input: 'D' })
  assert.equal(final.status, 'completed')
  const seen = traces[0].messages.filter((m) => m.role === 'user').map((m) => m.content)
  assert.deepEqual(seen, [cp.summary, 'B', 'C', 'D'])
  assert.equal(restored.history(threadId).length, 4)
  assert.equal(restored.record(ids[0]).run.usage.totalTokens, 10)
  assert.equal(restored.record(final.runId).entries.length, 2)
})
