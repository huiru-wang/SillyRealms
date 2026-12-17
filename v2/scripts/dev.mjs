import { spawn } from 'node:child_process'
import { setTimeout as wait } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const children = new Set()
let stopping = false
function stop(code = 0) {
  if (stopping) return
  stopping = true
  process.exitCode = code
  for (const child of children) child.kill('SIGTERM')
}
function start(file, cwd = root) {
  const child = spawn(process.execPath, [file], { cwd, stdio: 'inherit' })
  children.add(child)
  child.once('exit', (code) => {
    children.delete(child)
    stop(code ?? 1)
  })
  return child
}
process.once('SIGINT', () => stop())
process.once('SIGTERM', () => stop())
const server = start('apps/agent-server/dist/main.js')
const url = 'http://127.0.0.1:' + (process.env.SR_V2_PORT || 5321) + '/health/ready'
for (let n = 0; n < 100 && !stopping; n++) {
  const info = await fetch(url, { signal: AbortSignal.timeout(300) })
    .then((r) => r.json())
    .catch(() => null)
  if (info?.ready && info.pid === server.pid && !stopping) {
    start('node_modules/vite/bin/vite.js', root + 'apps/web/')
    break
  }
  if (n === 99) {
    console.error('Agent Server readiness timeout')
    stop(1)
  }
  await wait(100)
}
