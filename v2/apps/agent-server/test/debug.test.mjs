import test from 'node:test'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:net'
import assert from 'node:assert/strict'

test(
  'inspector resolves the V2 entry breakpoint, resumes to ready and shuts down',
  { timeout: 15000 },
  async (t) => {
    const path = mkdtempSync(join(tmpdir(), 'sr-check-'))
    const socket = createServer().listen(0, '127.0.0.1')
    await once(socket, 'listening')
    const port = socket.address().port
    await new Promise((resolve) => socket.close(resolve))
    const server = spawn(
      process.execPath,
      ['--enable-source-maps', '--inspect-brk=127.0.0.1:0', 'dist/main.js'],
      { env: { SR_V2_DATA: path, SR_V2_PORT: String(port) } },
    )
    const exit = once(server, 'exit')
    t.after(async () => {
      server.kill()
      await exit
      rmSync(path, { recursive: true, force: true })
    })
    const url = (await once(server.stderr, 'data'))[0].toString().match(/ws:\/\/[^\n ]+/)[0]
    const ws = new WebSocket(url)
    await once(ws, 'open')
    const send = (id, method, params = {}) => ws.send(JSON.stringify({ id, method, params }))
    const target = new URL('../dist/main.js', import.meta.url)
    const scripts = new Map()
    const script = new Promise(
      (resolve, reject) =>
        (ws.onmessage = ({ data }) => {
          const { method, params, error } = JSON.parse(data)
          if (error) return reject(new Error(error.message))
          if (method === 'Debugger.scriptParsed') scripts.set(params.scriptId, params)
          if (method === 'Debugger.paused') {
            const loc = params.callFrames[0].location
            if (scripts.get(loc.scriptId)?.url === target.href) resolve(scripts.get(loc.scriptId))
            else send(5, 'Debugger.resume')
          }
        }),
    )
    send(1, 'Debugger.enable')
    send(2, 'Debugger.setBreakpointByUrl', { url: target.href, lineNumber: 1 })
    send(3, 'Runtime.runIfWaitingForDebugger')
    const entry = await script
    assert.equal(entry.sourceMapURL, 'main.js.map')
    assert.deepEqual(JSON.parse(readFileSync(new URL(entry.sourceMapURL, target))).sources, [
      '../src/main.ts',
    ])
    const up = once(server.stdout, 'data')
    send(4, 'Debugger.resume')
    ws.close()
    await up
    assert.equal(
      (await fetch('http://127.0.0.1:' + port + '/health/ready').then((r) => r.json())).pid,
      server.pid,
    )
  },
)
