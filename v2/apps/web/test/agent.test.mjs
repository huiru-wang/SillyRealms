import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:net'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium } from 'playwright'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const port = async () => {
  const s = createServer().listen(0, '127.0.0.1')
  await once(s, 'listening')
  const n = s.address().port
  await new Promise((r) => s.close(r))
  return n
}
async function start(t, dev) {
  const data = mkdtempSync(join(tmpdir(), 'sr-browser-'))
  const server = await port(),
    web = dev ? await port() : server
  const url = 'http://127.0.0.1:' + web
  const env = {
    ...process.env,
    SR_V2_DATA: data,
    SR_V2_PORT: String(server),
    SR_V2_WEB_PORT: String(web),
    SR_V2_DEMO: '0',
  }
  delete env.SR_V2_API_KEY
  delete env.SR_V2_MODEL
  const child = spawn(process.execPath, [dev ? 'scripts/dev.mjs' : 'scripts/start.mjs'], {
    cwd: root,
    env,
    stdio: 'inherit',
  })
  const exit = once(child, 'exit')
  t.after(async () => {
    child.kill('SIGTERM')
    await exit
    rmSync(data, { recursive: true, force: true })
  })
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) throw Error('server exited')
    if (
      await fetch(url + '/health/ready')
        .then((r) => r.ok)
        .catch(() => false)
    )
      return url
    await sleep(100)
  }
  throw Error('not ready')
}
for (const dev of [false, true])
  test(dev ? 'development proxy' : 'release build', { timeout: 60000 }, async (t) => {
    const url = await start(t, dev)
    const browser = await chromium.launch({ channel: process.env.SR_BROWSER || 'chrome' })
    t.after(() => browser.close())
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    page.setDefaultTimeout(6000)
    const errors = []
    const listRequests = []
    page.on('request', (r) => {
      const u = new URL(r.url())
      if (r.method() === 'GET' && u.pathname === '/v1/runs' && !u.searchParams.has('requestId'))
        listRequests.push(u)
    })
    page.on('pageerror', (e) => errors.push(e.message))
    const button = (name) => page.getByRole('button', { name, exact: true })
    const visible = (text) => page.getByText(text, { exact: true }).first().waitFor()
    const api = async (path) => fetch(url + '/v1/' + path).then((r) => r.json())
    const message = page.getByRole('textbox', { name: '消息', exact: true })
    await page.goto(url + '/workspace')
    await visible('开始第一次对话')
    await button('体验本地演示').click()
    await visible('已连接')
    await message.fill('看看菜单')
    await message.dispatchEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true })
    assert.equal((await api('runs')).items.length, 0)
    await message.press('Enter')
    await visible('lookup · 调用中')
    const id = (await api('threads')).items[0].id
    assert.equal((await api('threads/' + id + '/view')).history.runs.length, 0)
    await page.reload()
    await page.locator('.reply').getByText('牛肉面 20 元', { exact: true }).waitFor()
    await visible('已连接')
    const first = await api('threads/' + id + '/view')
    assert.equal(first.history.runs.length, 1)
    assert.equal(first.history.runs[0].entries.length, 4)
    await message.fill('两份多少钱？')
    await message.press('Enter')
    await visible('40 元。')
    const view = await api('threads/' + id + '/view')
    assert.equal(
      view.history.runs.reduce((n, r) => n + r.usage.totalTokens, 0),
      375,
    )
    await page.locator('.meta').first().click()
    await visible('运行详情')
    await button('关闭').click()
    await message.fill('看看菜单')
    await message.press('Enter')
    await visible('lookup · 调用中')
    await button('停止').click()
    await button('恢复输入').waitFor()
    assert.equal((await api('threads/' + id + '/view')).history.runs.length, 2)
    await message.fill('原来的草稿')
    await button('＋ 新建对话').click()
    await visible('从一个问题开始')
    await message.fill('另一个草稿')
    await page.locator('.threads button').last().click()
    await visible('40 元。')
    assert.equal(await message.inputValue(), '原来的草稿')
    for (const width of [1440, 1024, 768, 390]) {
      await page.setViewportSize({ width, height: 820 })
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      const box = await button('发送').boundingBox()
      assert.ok(box.x + box.width <= width)
    }
    assert.equal(listRequests.length, 0)
    const existing = await api('runs')
    assert.equal(existing.items.length, 3)
    if (!dev) {
      const agentId = (await api('agents')).items[0].id
      const modelConfigId = (await api('model-configs')).items[0].id
      for (let i = 0; i < 18; i++) {
        const res = await fetch(url + '/v1/runs', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            agentId,
            modelConfigId,
            input: '简答',
            requestId: 'audit-' + i,
          }),
        })
        assert.equal(res.status, 202)
      }
    }
    await button('打开导航').click()
    await page.getByRole('button', { name: '运行记录', exact: true }).first().click()
    await page.locator('.audit').first().waitFor()
    assert.equal(listRequests.length, 1)
    assert.equal(await page.locator('.audit').count(), dev ? 3 : 20)
    if (!dev) {
      await button('加载更多记录').click()
      await page.locator('.audit').nth(20).waitFor()
      assert.equal(listRequests.length, 2)
      assert.ok(listRequests[1].searchParams.get('cursor'))
      assert.equal(await button('加载更多记录').count(), 0)
    }
    assert.deepEqual(errors, [])
  })

test(
  'empty server, edit models and nodes, inspect temporary run and preserve conflicting draft',
  { timeout: 40000 },
  async (t) => {
    const url = await start(t, false)
    const b = await chromium.launch({ channel: process.env.SR_BROWSER || 'chrome' })
    t.after(() => b.close())
    const p = await b.newPage()
    p.setDefaultTimeout(6000)
    const click = (name, page = p) => page.getByRole('button', { name, exact: true }).click()
    const name = (page) => page.getByRole('textbox', { name: '名称', exact: true })
    await p.goto(url)
    await click('配置模型')
    await name(p).fill('离线测试')
    await click('保存模型配置')
    await p.getByText('已保存 · 修订 1').waitFor()
    await click('设为默认')
    await p.getByRole('button', { name: 'Agent 管理', exact: true }).click()
    await name(p).fill('问答助手')
    await p.getByLabel('lookup').check()
    await p.getByLabel('测试模型').selectOption({ label: '离线测试' })
    await click('运行测试')
    await p
      .getByRole('dialog')
      .getByText(/已完成 · 330/)
      .waitFor()
    await click('关闭')
    await p.getByLabel('超出窗口时').selectOption('rolling_summary')
    await p.getByLabel('摘要指令').fill('保留决定与未完成事项')
    await click('＋ 摘要')
    const summaryNode = p.locator('.node').filter({ hasText: '摘要' })
    await summaryNode.getByLabel('上移').click()
    await summaryNode.getByLabel('上移').click()
    await click('保存Agent')
    await p.getByText('已保存 · 修订 1').waitFor()
    const other = await b.newPage()
    await other.goto(url)
    await other.getByRole('button', { name: 'Agent 管理', exact: true }).click()
    await click('问答助手', other)
    assert.equal(await other.getByLabel('超出窗口时').inputValue(), 'rolling_summary')
    assert.equal(await other.getByLabel('摘要指令').inputValue(), '保留决定与未完成事项')
    await name(p).fill('第一版')
    await click('保存Agent')
    await p.getByText('已保存 · 修订 2').waitFor()
    await name(other).fill('冲突的草稿')
    await click('保存Agent', other)
    await other
      .getByRole('alert')
      .getByText(/另一个页面/)
      .waitFor()
    assert.equal(await name(other).inputValue(), '冲突的草稿')
    const records = await fetch(url + '/v1/runs').then((r) => r.json())
    assert.equal(records.items.length, 1)
    assert.equal(records.items[0].threadId, null)
  },
)

test(
  'lost and late receipts, dropped connection and manual retry reuse one submission',
  { timeout: 40000 },
  async (t) => {
    const url = await start(t, false)
    const b = await chromium.launch({ channel: process.env.SR_BROWSER || 'chrome' })
    t.after(() => b.close())
    const p = await b.newPage()
    p.setDefaultTimeout(7500)
    await p.goto(url)
    await p.getByText('体验本地演示').click()
    const field = p.getByRole('textbox', { name: '消息', exact: true })
    await p.getByText('已连接').waitFor()
    const ids = []
    await p.route('**/v1/runs', async (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      ids.push(route.request().postDataJSON().requestId)
      if (ids.length === 1) return route.abort()
      const res = await route.fetch()
      if (ids.length === 2) return route.abort()
      await sleep(500)
      await route.fulfill({ response: res })
    })
    await field.fill('看看菜单')
    await field.press('Enter')
    await p.getByRole('button', { name: '核对' }).click()
    await p.getByText('lookup · 调用中').waitFor()
    assert.equal(ids[0], ids[1])
    await p.context().setOffline(true)
    await sleep(1000)
    await p.context().setOffline(false)
    await p.getByText('已连接').waitFor()
    await p.locator('.meta').filter({ hasText: '330 Token' }).waitFor()
    await p.getByText('lookup · 完成').waitFor()
    await p.locator('.reply').getByText('牛肉面 20 元', { exact: true }).waitFor()
    await field.fill('两份多少钱？')
    await field.press('Enter')
    await p.getByText('40 元。').waitFor()
    await field.fill('新的输入')
    await sleep(650)
    assert.equal(await field.inputValue(), '新的输入')
    assert.equal((await fetch(url + '/v1/runs').then((r) => r.json())).items.length, 2)
    assert.equal(await p.locator('article').count(), 2)
  },
)

test('V2 import validates drafts, keeps node order, and rebinds credentials', async (t) => {
  const url = await start(t, false)
  const b = await chromium.launch({ channel: process.env.SR_BROWSER || 'chrome' })
  t.after(() => b.close())
  const p = await b.newPage()
  p.setDefaultTimeout(5000)
  const click = (name) => p.getByRole('button', { name, exact: true }).click()
  async function roundTrip() {
    const exportFile = p.waitForEvent('download')
    await click('导出')
    const path = await (await exportFile).path()
    const parsed = JSON.parse(readFileSync(path, 'utf8'))
    await p.locator('input[type=file]').setInputFiles(path)
    await p.getByRole('button', { name: '归档' }).waitFor({ state: 'hidden' })
    return parsed.value
  }
  await p.goto(url)
  await click('体验本地演示')
  await p.getByText('已连接').waitFor()
  await click('模型配置')
  await click('本地演示')
  const m = await roundTrip()
  assert.ok(!('credentialRef' in m))
  assert.equal(await p.getByLabel('服务端凭据').inputValue(), '')
  await p.getByLabel('服务端凭据').selectOption('fixture-local')
  await click('保存模型配置')
  await p.getByText('已保存 · 修订 1').waitFor()
  await click('Agent 管理')
  await click('菜单助手')
  const a = await roundTrip()
  assert.deepEqual(
    a.nodes.map((n) => n.type),
    ['template', 'history', 'input'],
  )
  assert.equal(await p.getByLabel('lookup').isChecked(), true)
  await p.locator('input[type=file]').setInputFiles({
    name: 'bad.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ format: 'sr2/agents/1', value: { ...a, tools: ['absent'] } })),
  })
  await p
    .getByRole('alert')
    .getByText(/unavailable_tool/)
    .waitFor()
  assert.equal(await p.getByLabel('lookup').isChecked(), true)
  assert.equal((await fetch(url + '/v1/agents').then((r) => r.json())).items.length, 1)
})

test(
  'dev launcher fails on port conflict without terminating the existing listener',
  { timeout: 15000 },
  async (t) => {
    const blocker = createServer((socket) => socket.destroy()).listen(0, '127.0.0.1')
    await once(blocker, 'listening')
    t.after(() => blocker.close())
    const data = mkdtempSync(join(tmpdir(), 'sr-conflict-'))
    t.after(() => rmSync(data, { recursive: true, force: true }))
    const dev = spawn(process.execPath, ['scripts/dev.mjs'], {
      cwd: root,
      env: { SR_V2_DATA: data, SR_V2_PORT: String(blocker.address().port) },
      stdio: 'pipe',
    })
    let error = ''
    dev.stderr.on('data', (c) => {
      error += c
    })
    t.after(() => dev.kill())
    const [status] = await once(dev, 'exit')
    assert.notEqual(status, 0)
    assert.match(error, /EADDRINUSE/)
    assert.ok(blocker.listening)
  },
)
