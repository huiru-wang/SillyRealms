import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { setTimeout as wait } from 'node:timers/promises'
import { standalone } from '../dist/app/standalone.js'
import { localConfig, menu } from '../dist/infrastructure/local.js'

async function fixture(t, opts = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'sr-http-'))
  const app = standalone(join(dir, 'test.db'), { env: {}, ...opts })
  t.after(async () => {
    await app.close()
    rmSync(dir, { recursive: true, force: true })
  })
  app.server.listen(0, '127.0.0.1')
  await once(app.server, 'listening')
  const root = 'http://127.0.0.1:' + app.server.address().port + '/v1/'
  const api = async (path, body, status = 200, method = 'POST') => {
    const res = await fetch(
      root + path,
      body ? { method, body: JSON.stringify(body), headers: { 'content-type': 'application/json' } } : {},
    )
    const data = await res.json()
    assert.equal(res.status, status, JSON.stringify(data).slice(0, 300))
    return data
  }
  async function done(id) {
    for (let i = 0; i < 150; i++) {
      const r = await api('runs/' + id + '?include=diagnostics')
      if (r.status !== 'running') return r
      await wait(20)
    }
    assert.fail('timeout')
  }
  return { api, root, done, ...app }
}
test('empty catalog, revisions, receipt conflict and real HTTP snapshots', async (t) => {
  const { api, done, root, store } = await fixture(t, { delay: 20 })
  assert.deepEqual((await api('agents')).items, [])
  await api('model-configs', { value: localConfig }, 201)
  await api('agents', { value: menu }, 201)
  await api('agents/menu', { value: menu, revision: 1 }, 200, 'PUT')
  await api('agents/menu', { value: menu, revision: 1 }, 409, 'PUT')
  const thread = await api('threads', {}, 201)
  const body = {
    threadId: thread.id,
    requestId: 'q1',
    expectedHead: null,
    agentId: 'menu',
    modelConfigId: 'local',
    input: '看看菜单',
  }
  await api('runs', { ...body, temperature: 1 }, 400)
  const receipt = await api('runs', body, 202)
  const id = receipt.runId
  assert.equal((await api('runs?requestId=q1')).runId, id)
  await api('runs', { ...body, input: 'changed' }, 409)
  const path = 'threads/' + thread.id
  let view
  for (let i = 0; i < 30; i++) {
    view = await api(path + '/view')
    if (view.activeRun?.toolCalls.length) break
    await wait(5)
  }
  assert.equal(view.activeRun.toolCalls[0].status, 'running')
  assert.deepEqual(view.history.runs, [])
  const final = await done(id)
  assert.equal(final.usage.totalTokens, 330)
  assert.equal(final.status, 'completed')
  assert.equal(final.entries.length, 4)
  assert.doesNotMatch(JSON.stringify(final), /lookup-internal|credentialRef|thinkingSignature/)
  assert.equal((await api('runs', body, 202)).runId, id)
  const events = await fetch(root + 'events?threadId=' + thread.id + '&after=' + view.cursor)
  const reader = events.body.pipeThrough(new TextDecoderStream()).getReader()
  let stream = ''
  while (!stream.includes('stream.ready')) stream += (await reader.read()).value
  assert.match(stream, /tool.ended/)
  assert.match(stream, /run.completed/)
  assert.doesNotMatch(stream, /tool.started/)
  store.updateData(id, 'sample', { key: true })
  while (!stream.includes('data.changed')) stream += (await reader.read()).value
  await reader.cancel()
  const after = await api(path + '/view')
  assert.equal(after.history.runs[0].data.sample.key, true)
  assert.equal(after.activeRun, null)
  await api('events?threadId=' + thread.id + '&after=999999', undefined, 409)
  const submit = async (requestId, expectedHead) =>
    done((await api('runs', { ...body, requestId, input: '两份多少钱', expectedHead }, 202)).runId)
  const r2 = await submit('r2', id)
  const r3 = await submit('r3', r2.runId)
  const page = await api(path + '/history?limit=1')
  assert.equal(page.runs[0].runId, r3.runId)
  await api(path + '/head', { expectedHead: r3.runId, headRunId: id })
  await submit('r4', id)
  const older = await api(path + '/history?cursor=' + page.nextCursor)
  assert.deepEqual(
    older.runs.map((r) => r.runId),
    [id, r2.runId],
  )
  const other = await api('threads', {}, 201)
  await api('threads/' + other.id + '/history?cursor=' + page.nextCursor, undefined, 400)
})
test('itinerary from two providers with repeated real tools and temporary definition', async (t) => {
  const providers = ['city', 'time'].map((id) => ({
    id,
    async resolve() {
      return { [id]: id }
    },
  }))
  const { api, done } = await fixture(t, { seed: true, providers })
  const definition = {
    ...menu,
    nodes: [
      { id: 'guide', role: 'system', type: 'template', content: '<%- city %> / <%- time %>' },
      menu.nodes[2],
    ],
  }
  const { runId } = await api(
    'runs',
    { definition, modelConfigId: 'local', requestId: 'trip', input: '列车行程' },
    202,
  )
  const r = await done(runId)
  assert.equal(r.threadId, null)
  assert.equal(r.diagnostics.messages[0].text, 'city / time')
  assert.equal(r.toolCalls.length, 2)
  assert.equal(r.usage.totalTokens, 460)
  assert.equal(r.diagnostics.events.filter((e) => e.type === 'model.started').length, 3)
  assert.equal(r.entries.filter((e) => e.message.role === 'toolResult').length, 2)
})
test('real Pi OpenAI-compatible transport with local HTTP service only', async (t) => {
  const calls = []
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    calls.push({ body: JSON.parse(body), authorization: req.headers.authorization })
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    const chunk = {
      id: 'test',
      object: 'chat.completion.chunk',
      created: 1234,
      model: 'example',
      choices: [{ index: 0, delta: { role: 'assistant', content: '本地响应' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 11, completion_tokens: 5, total_tokens: 16 },
    }
    res.end('data: ' + JSON.stringify(chunk) + '\n\ndata: [DONE]\n\n')
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const { api, done } = await fixture(t, {
    env: {
      SR_V2_API_KEY: 'local-test-key',
      SR_V2_MODEL: 'example',
      SR_V2_BASE_URL: 'http://127.0.0.1:' + server.address().port + '/v1',
    },
  })
  await api(
    'model-configs',
    {
      value: {
        ...localConfig,
        providerId: 'openai',
        modelId: 'example',
        credentialRef: 'server-openai',
        config: { maxOutputTokens: 256, temperature: 0 },
      },
    },
    201,
  )
  const { runId } = await api(
    'runs',
    { requestId: 'q', modelConfigId: 'local', definition: { ...menu, tools: [] }, input: 'hello' },
    202,
  )
  const r = await done(runId)
  assert.equal(r.status, 'completed', JSON.stringify(r))
  assert.equal(calls.length, 1)
  assert.equal(calls[0].authorization, 'Bearer local-test-key')
  assert.equal(calls[0].body.temperature, 0)
  assert.equal(r.entries.at(-1).message.content, '本地响应')
  assert.equal(r.usage.totalTokens, 16)
  assert.equal(r.usageStatus, 'partial')
  assert.doesNotMatch(JSON.stringify(r), /local-test-key/)

  const thread = await api('threads', {}, 201)
  const definition = {
    ...menu,
    nodes: [{ type: 'summary', id: 's' }, { type: 'history', id: 'h' }, menu.nodes[2]],
    contextStrategy: { compression: 'rolling_summary', summaryPrompt: 'Merge facts', maxInputTokens: 2000 },
  }
  const send = async (requestId, input, expectedHead) =>
    done(
      (
        await api(
          'runs',
          { requestId, threadId: thread.id, expectedHead, input, definition, modelConfigId: 'local' },
          202,
        )
      ).runId,
    )
  const first = await send('long', 'A'.repeat(1300), null)
  assert.equal(first.status, 'completed', first.error)
  const second = await send('next', 'B'.repeat(600), first.runId)
  assert.equal(second.status, 'completed', second.error)
  const summary = calls.find((c) => JSON.stringify(c.body.messages).includes('Merge facts'))
  assert.ok(summary)
  assert.equal(summary.authorization, 'Bearer local-test-key')
  assert.equal(summary.body.tools, undefined)
  assert.equal(summary.body.temperature, 0)
  assert.ok(JSON.stringify(summary.body.messages).includes('A'.repeat(1300)))
  assert.ok(!JSON.stringify(summary.body.messages).includes('B'.repeat(600)))
  assert.equal(calls.length, 4)
  assert.doesNotMatch(JSON.stringify(calls.at(-1).body.messages), /AAAA/)
  assert.match(JSON.stringify(calls.at(-1).body.messages), /本地响应/)
  assert.equal(second.entries.find((e) => e.type === 'compaction').summary, '本地响应')
  assert.equal(second.usage.totalTokens, 32)
  assert.equal(second.usageStatus, 'partial')
  assert.equal(second.diagnostics.events.filter((e) => e.type === 'summary.started').length, 1)
  const page = await api('runs?threadId=' + thread.id + '&limit=1')
  assert.equal(page.items[0].id, second.runId)
  const older = await api('runs?threadId=' + thread.id + '&cursor=' + page.nextCursor)
  assert.deepEqual(
    older.items.map((r) => r.id),
    [first.runId],
  )
  await api('runs?cursor=' + page.nextCursor, undefined, 400)
})

test(
  'two streams with global offsets, replay boundary and unthreaded cancellation',
  { timeout: 8000 },
  async (t) => {
    const { api, root, done, store } = await fixture(t, { seed: true, delay: 18 })
    const submit = async (threadId, requestId) =>
      api(
        'runs',
        { threadId, requestId, expectedHead: null, agentId: 'menu', modelConfigId: 'local', input: '简答' },
        202,
      )
    const a = await api('threads', {}, 201),
      b = await api('threads', {}, 201)
    const pa = await submit(a.id, 'a'),
      pb = await submit(b.id, 'b')
    await Promise.all([done(pa.runId), done(pb.runId)])
    const target = store.require('runs', pa.runId)
    store.transaction(() => {
      while (store.db.lastEvent().offset < 118) store.emit(target, 'data.changed', { namespace: 'a' })
      store.updateData(pb.runId, 'b', {})
      for (let n = 120; n <= 122; n++) assert.equal(store.emit(target, 'data.changed', { n }).offset, n)
    })
    const stream = await fetch(root + 'events?threadId=' + a.id + '&after=118')
    const reader = stream.body.pipeThrough(new TextDecoderStream()).getReader()
    store.updateData(pa.runId, 'live', {})
    let buf = ''
    while (!buf.includes('id: 123')) buf += (await reader.read()).value
    assert.deepEqual(
      [...buf.matchAll(/^id: (\d+)/gm)].map((m) => +m[1]),
      [120, 121, 122, 123],
    )
    assert.ok(
      buf.indexOf('"through":122') > buf.indexOf('id: 122') &&
        buf.indexOf('"through":122') < buf.indexOf('id: 123'),
    )
    await reader.cancel()
    const r = await api(
      'runs',
      {
        threadId: a.id,
        expectedHead: pa.runId,
        requestId: 'q',
        modelConfigId: 'local',
        agentId: 'menu',
        input: '看看菜单',
      },
      202,
    )
    const draft = await api(
      'runs',
      { requestId: 'draft', definition: menu, modelConfigId: 'local', input: '看看菜单' },
      202,
    )
    await api('runs/' + draft.runId + '/cancel', {})
    assert.equal((await done(draft.runId)).status, 'cancelled')
    assert.equal((await done(r.runId)).status, 'completed')
    assert.equal((await api('threads/' + a.id + '/view')).history.runs.length, 2)
  },
)
