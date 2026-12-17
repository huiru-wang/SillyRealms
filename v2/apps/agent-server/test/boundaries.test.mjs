import test from 'node:test'
import assert from 'node:assert/strict'
import { Store, createAgentRuntime } from '../dist/agent/index.js'
import { localBinding, menu, localConfig, lookup, answer } from '../dist/infrastructure/local.js'
import { Views } from '../dist/app/views.js'
import { zero } from '../dist/agent/usage.js'

const request = { agentId: 'menu', modelConfigId: 'local', input: '看看菜单' }
const usage = (n) => ({ ...zero(), totalTokens: n })
const call = (id, name = 'lookup', args = { id: 'menu' }) => ({
  type: 'toolCall',
  name,
  id,
  arguments: args,
})
function prepare(messages, tool = lookup(), extra = {}) {
  const store = new Store()
  const traces = []
  const runtime = createAgentRuntime({
    store,
    agents: [menu],
    models: [localConfig],
    tools: [tool],
    resolve: async () =>
      localBinding(0, async (ctx) => {
        const part = messages[traces.length]
        traces.push(ctx)
        return {
          ...answer(ctx),
          content: [{ type: 'text', text: 'ok' }],
          usage: usage(1),
          stopReason: 'stop',
          ...part,
        }
      }),
    ...extra,
  })
  const thread = store.createThread()
  return { store, traces, runtime, thread, run: () => runtime.run({ ...request, threadId: thread.id }) }
}
test('known usage per call, tools, branches and no-thread result', async () => {
  const base = lookup()
  const { run, runtime, thread, store, traces } = prepare(
    [
      { content: [call('a')], usage: usage(150), stopReason: 'toolUse' },
      { usage: usage(160) },
      { usage: usage(30) },
      { usage: usage(50) },
    ],
    {
      ...base,
      async execute(...args) {
        return { ...(await base.execute(...args)), usage: usage(10) }
      },
    },
  )
  const a = await run()
  const b = await runtime.run(request)
  assert.equal(a.usage.totalTokens, 320)
  assert.equal(a.usage.totalTokens + b.usage.totalTokens, 350)
  store.move(thread.id, a.runId, null)
  await run()
  const view = new Views(store).view(thread.id, 20)
  assert.equal(view.history.runs.length, 1)
  assert.equal(view.totals.usage.totalTokens, 370)
  assert.equal(view.totals.usage.totalTokens + b.usage.totalTokens, 400)
  assert.equal(traces.length, 4)
})
test('two same-argument calls execute serially, errors and truncation are paired without side effects', async () => {
  const real = []
  const { run, store } = prepare(
    [
      {
        stopReason: 'toolUse',
        content: [call('1'), call('2'), call('3', 'missing'), call('4', 'lookup', {})],
      },
      { stopReason: 'length', content: [call('5')] },
      {},
    ],
    {
      ...lookup(),
      async execute(a, s) {
        real.push('start' + s.callId)
        await Promise.resolve()
        real.push('end' + s.callId)
        return lookup().execute(a, s)
      },
    },
  )
  const a = await run()
  assert.deepEqual(real, ['start1', 'end1', 'start2', 'end2'])
  assert.equal(a.status, 'completed')
  const messages = store.record(a.runId).entries.map((e) => e.message)
  assert.deepEqual(
    messages.filter((m) => m.role === 'toolResult').map((m) => m.isError),
    [false, false, true, true, true],
  )
})
test('length, missing final response and batch limits cannot advance head', async () => {
  for (const record of [
    { stopReason: 'length' },
    { stopReason: 'error' },
    { stopReason: 'aborted' },
    { content: [] },
    { stopReason: 'toolUse', content: Array.from({ length: 33 }, (_, i) => call('c' + i)) },
  ]) {
    const { run, store, thread } = prepare([record])
    const r = await run()
    assert.equal(r.status, 'failed')
    assert.equal(store.history(thread.id).length, 0)
    assert.equal(store.db.list('events').filter((e) => e.type === 'tool.started').length, 0)
  }
  const { traces, run } = prepare(
    Array.from({ length: 9 }, () => ({ stopReason: 'toolUse', content: [call('a')] })),
  )
  assert.equal((await run()).error, 'limit_exceeded')
  assert.equal(traces.length, 8)
})
test('no history with zero limits and no prompt duplication from the disabled node', async () => {
  const agent = {
    ...menu,
    nodes: [
      { type: 'history', lastRuns: 0, id: 'a' },
      menu.nodes[2],
      { type: 'input', id: 'off', enabled: false },
    ],
  }
  const { traces, run, store } = prepare([{}, {}], lookup(), { agents: [agent] })
  store.history = () => assert.fail('unexpected history read')
  await run()
  await run()
  assert.deepEqual(
    traces[1].messages.map((m) => m.role),
    ['system', 'user'],
  )
})
test('thinking and signatures survive private round trip only, stream observers cannot change recorded data', async () => {
  const { store, runtime, run } = prepare([
    {
      content: [
        { type: 'thinking', thinking: 'opaque', thinkingSignature: 'private', redacted: true },
        { type: 'thinking', thinking: 'visible', thinkingSignature: 'private' },
        { type: 'text', text: 'ok' },
      ],
    },
  ])
  runtime.subscribe((e) => {
    e.data.text = 'mutated'
  })
  const r = await run()
  const original = store.record(r.runId)
  assert.match(JSON.stringify(original), /private/)
  original.run.usage.totalTokens = 9999
  const detail = new Views(store).detail(r.runId, true)
  assert.equal(detail.thinking, 'visible')
  assert.doesNotMatch(JSON.stringify(detail), /opaque|private|mutated/)
  assert.equal(detail.usage.totalTokens, 1)
})
test('cancel before request, before commit and after external write', async () => {
  for (const point of ['run.created', 'model.ended', 'tool.ended']) {
    let writes = 0
    const { runtime, traces, run, store } = prepare(
      [{ content: [call('write'), call('next')], stopReason: 'toolUse' }],
      {
        ...lookup(),
        async execute(...args) {
          writes++
          return lookup().execute(...args)
        },
      },
    )
    runtime.subscribe((e) => {
      if (e.type === point) void runtime.cancel(e.runId)
    })
    const r = await run()
    assert.equal(r.status, 'cancelled')
    assert.equal(traces.length, point === 'run.created' ? 0 : 1)
    assert.equal(writes, point === 'tool.ended' ? 1 : 0)
    assert.equal(store.db.list('events').filter((e) => e.type === 'run.cancelled').length, 1)
  }
})
test('failed entry transaction stops continuation and exposes only the committed facts', async () => {
  const { store, run, traces } = prepare([{}])
  const write = store.db.write.bind(store.db)
  store.db.write = (table, e) => {
    write(table, e)
    if (e.type === 'model.ended') throw Error('write failed')
  }
  const r = await run()
  assert.equal(r.status, 'failed')
  assert.equal(r.usageStatus, 'unknown')
  assert.equal(traces.length, 1)
  assert.equal(store.record(r.runId).entries.length, 1)
})
