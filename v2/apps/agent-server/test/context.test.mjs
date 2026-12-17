import test from 'node:test'
import assert from 'node:assert/strict'
import { render } from '../dist/infrastructure/render.js'
import { Store } from '../dist/agent/store.js'
import { createAgentRuntime } from '../dist/agent/runtime.js'
import { localBinding, localConfig, lookup, menu, answer } from '../dist/infrastructure/local.js'
import { alias } from '../dist/agent/tools.js'

const q = { modelConfigId: 'local', agentId: 'menu', input: '看看菜单' }
function app(extra = {}) {
  const store = new Store()
  const runtime = createAgentRuntime({
    store,
    resolve: async () => localBinding(),
    agents: [menu],
    models: [localConfig],
    tools: [lookup()],
    render,
    ...extra,
  })
  return { store, ...runtime }
}
test('QuickJS supports EJS and YAML, isolated globals, interrupted template and missing variable', async () => {
  const signal = new AbortController().signal
  const raw = await render(
    '<% if(a.x>b.y){ %><%- json([b.y]) %> <%- yaml(a) %><% } %>',
    { a: { x: 1 }, b: { y: 0 } },
    signal,
  )
  assert.match(raw, /\[0\] x: 1/)
  assert.equal(await render('<% globalThis.z=1 %><%- typeof process %>', {}, signal), 'undefined')
  assert.equal(
    await render('<%- typeof z %> <%- text %>', { text: '<%= other %>' }, signal),
    'undefined <%= other %>',
  )
  for (const source of [
    '<% while(true){} %>',
    '<%= missing %>',
    '<%- include("index") %>',
    "<%- 'a'.repeat(200000) %>",
  ]) {
    await assert.rejects(render(source, {}, signal))
  }
  const bad = await app().run({
    modelConfigId: 'local',
    definition: {
      ...menu,
      nodes: [{ id: 'guide', type: 'template', role: 'user', content: '<%=missing%>' }],
    },
  })
  assert.match(bad.error, /template_failed.guide/)
})
test('providers and templates run once per run, scope frozen, tool observes later write', async () => {
  let n = 0,
    current = 'A'
  const seen = []
  const providers = [
    {
      id: 'one',
      async resolve() {
        n++
        return { value: current }
      },
    },
    {
      id: 'two',
      async resolve() {
        n++
        return { name: 'test' }
      },
    },
  ]
  const tool = lookup()
  const { store, run } = app({
    providers,
    tools: [
      {
        ...tool,
        async execute(args, s) {
          assert.ok(Object.isFrozen(s.agent))
          seen.push(current)
          current = 'B'
          return tool.execute(args, s)
        },
      },
    ],
  })
  const r = await run({
    modelConfigId: 'local',
    input: '列车',
    definition: {
      ...menu,
      nodes: [
        { type: 'template', id: 'x', role: 'system', content: '<%- name %> <%- value %>' },
        menu.nodes[2],
      ],
    },
  })
  assert.equal(r.status, 'completed')
  assert.equal(n, 2)
  assert.deepEqual(seen, ['A', 'B'])
  assert.equal(store.record(r.runId).run.snapshot.messages[0].content, 'test A')
  const duplicate = app({
    providers: [
      ...providers,
      {
        id: 'three',
        async resolve() {
          return { value: 'C' }
        },
      },
    ],
  })
  assert.match((await duplicate.run(q)).error, /context_conflict/)
})
test('input and total budget boundaries, no extra network request', async () => {
  for (const [count, maxTotal, expected] of [
    [6500, 10524, 2],
    [6501, 10524, 0],
    [6500, 10523, 1],
  ]) {
    let requests = 0
    const { run } = app({
      limits: { maxInput: 7000, maxTotal },
      models: [{ ...localConfig, config: { maxOutputTokens: 1024 } }],
      agents: [{ ...menu, contextStrategy: { compression: 'trim', maxInputTokens: 6500 } }],
      resolve: async () => ({
        ...localBinding(0, async (ctx) => {
          const a = answer(ctx)
          requests++
          if (requests === 1) a.usage.totalTokens = 3000
          return a
        }),
        count: () => count,
      }),
    })
    const r = await run(q)
    assert.equal(requests, expected)
    assert.equal(r.status, expected === 2 ? 'completed' : 'failed')
  }
})
test('extract whole turns without deleting history, re-use same branch and rewind', async () => {
  const agent = {
    ...menu,
    tools: [],
    nodes: [{ id: 's', type: 'summary' }, ...menu.nodes],
    contextStrategy: { compression: 'extract', excerptTokens: 128, maxInputTokens: 100 },
  }
  const history = []
  const { threads, run, store } = app({
    agents: [agent],
    resolve: async () => ({
      ...localBinding(),
      count: (messages) => {
        history.push(messages)
        return messages.filter((m) => m.role === 'assistant').length * 80 + 30
      },
    }),
  })
  const { id: threadId } = await threads.create()
  const a = await run({ ...q, threadId, input: 'A' })
  const b = await run({ ...q, threadId, input: 'B' })
  const e = store.record(b.runId).entries.find((e) => e.type === 'compaction')
  assert.equal(e.id, e.firstKeptEntryId)
  assert.match(e.summary, /A/)
  assert.equal(store.history(threadId).length, 2)
  await run({ ...q, threadId, input: 'C' })
  assert.equal(history.at(-1).filter((m) => m.role === 'assistant').length, 0)
  store.move(threadId, store.require('threads', threadId).headRunId, null)
  await run({ ...q, threadId, input: 'D' })
  assert.equal(history.at(-1).length, 2)
  assert.equal(store.record(a.runId).run.input, 'A')
})
test('stable aliases, serial tool calls, timeout with unknown side effects stops continuation', async () => {
  assert.notEqual(alias('first.lookup'), alias('second.lookup'))
  let count = 0
  const { run, store } = app({
    tools: [lookup(100)],
    limits: { toolMs: 10 },
    resolve: async () =>
      localBinding(0, async (c) => {
        count++
        return answer(c)
      }),
  })
  const r = await run(q)
  assert.equal(r.status, 'failed')
  assert.equal(count, 1)
  assert.equal(r.usageStatus, 'partial')
  assert.ok(store.db.list('events').some((e) => e.type === 'tool.unknown'))
})

test('cancelling template evaluation does not block the HTTP event loop or send a request', async () => {
  const { store, run, cancel } = app()
  const work = run({
    modelConfigId: 'local',
    definition: {
      ...menu,
      nodes: [{ id: 'loop', type: 'template', role: 'user', content: '<% while(true){} %>' }],
    },
  })
  await new Promise((resolve) => setTimeout(resolve, 30))
  const [active] = store.db.list('runs')
  assert.equal(active.status, 'running')
  await cancel(active.id)
  const final = await work
  assert.equal(final.status, 'cancelled')
  assert.equal(final.usage.totalTokens, 0)
  assert.equal(store.db.list('events').filter((e) => e.type === 'model.started').length, 0)
})

test('versions and variables stay local across simultaneous runs; old tool declarations never survive replay', async () => {
  const traces = []
  const { store, run } = app({
    providers: [
      {
        id: 'context',
        version: 'v1',
        async resolve(scope) {
          return { marker: scope.threadId }
        },
      },
    ],
    resolve: async () =>
      localBinding(0, async (c) => {
        traces.push(c.messages)
        return answer(c)
      }),
  })
  const threads = [
    store.createThread({ initialMessages: [{ role: 'user', content: 'opening' }], initialData: {} }),
    store.createThread(),
  ]
  const results = await Promise.all(threads.map((t) => run({ ...q, threadId: t.id })))
  const first = store.record(results[0].runId)
  for (const [i, r] of results.entries()) {
    const { snapshot } = store.record(r.runId).run
    assert.equal(snapshot.providerVersions.context, 'v1')
    assert.equal(snapshot.variables.marker, threads[i].id)
  }
  assert.equal(first.run.snapshot.messages[1].content, 'opening')
  const mid = first.run.id
  store.transaction(() =>
    store.db.write('entries', {
      id: 'fixed',
      runId: mid,
      seq: 5,
      type: 'message',
      timestamp: 1,
      message: {
        role: 'system',
        content: 'remember',
        sections: { a: 'rule' },
        timestamp: 1,
        toolsAdded: [{ name: 'old', parameters: { type: 'object' }, description: 'old' }],
      },
    }),
  )
  const definition = {
    ...menu,
    tools: [],
    nodes: [
      { type: 'template', id: 'example', role: 'assistant', content: '牛肉面 20 元' },
      menu.nodes[1],
      menu.nodes[2],
    ],
  }
  const last = await run({ definition, threadId: threads[0].id, modelConfigId: 'local', input: '简答' })
  assert.equal(last.status, 'completed')
  const actual = traces.at(-1)
  const system = actual.find((m) => m.role === 'system')
  assert.deepEqual(system.sections, { a: 'rule' })
  assert.equal(system.toolsAdded, undefined)
  assert.equal(
    actual.filter((m) => m.role === 'assistant' && m.content[0]?.text === '牛肉面 20 元').length,
    2,
  )
  assert.equal(store.record(last.runId).run.snapshot.ranges.length, 3)
  assert.equal(store.record(mid).entries.at(-1).message.toolsAdded[0].name, 'old')
})
test('large result is bounded, different origins share a local name without sharing implementation', async () => {
  const toolNames = ['alpha.lookup', 'beta.lookup']
  const executed = []
  const { run, store } = app({
    agents: [{ ...menu, tools: toolNames }],
    tools: toolNames.map((name, i) => ({
      ...lookup(),
      name,
      async execute() {
        executed.push(name)
        return { content: [{ type: 'text', text: i ? 'second' : 'X'.repeat(300000) }], isError: false }
      },
    })),
    resolve: async () =>
      localBinding(0, async (ctx) => {
        const msg = answer(ctx)
        if (ctx.messages.at(-1).role !== 'toolResult') {
          msg.stopReason = 'toolUse'
          msg.content = toolNames.map((name, i) => ({
            type: 'toolCall',
            id: 'call' + i,
            name: alias(name),
            arguments: { id: 'menu' },
          }))
        }
        return msg
      }),
  })
  const r = await run(q)
  assert.equal(r.status, 'completed')
  const { run: row, entries } = store.record(r.runId)
  assert.deepEqual(executed, toolNames)
  assert.deepEqual(Object.values(row.snapshot.aliases), toolNames)
  assert.equal(entries[2].message.content[0].text, 'result_too_large')
  assert.equal(entries[3].message.content[0].text, 'second')
})
