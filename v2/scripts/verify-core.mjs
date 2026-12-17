import { mkdtempSync, cpSync, rmSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import assert from 'node:assert/strict'
const root = fileURLToPath(new URL('../', import.meta.url))
const cwd = mkdtempSync(join(tmpdir(), 'sr-core-'))
const env = { ...process.env, NODE_PATH: '', CI: '1' }
function run(args, success = true) {
  const p = spawnSync('pnpm', args, { cwd, env, timeout: 120000, encoding: 'utf8' })
  if (p.error) throw p.error
  if ((p.status === 0) !== success) {
    console.error(p.stdout, p.stderr)
    throw Error(args.join(' '))
  }
  console.log(args.join(' '), success ? 'OK' : 'expected failure')
  return p.stdout
}
try {
  for (const name of [
    'package.json',
    'pnpm-workspace.yaml',
    'pnpm-lock.yaml',
    'tsconfig.base.json',
    '.node-version',
    'packages/protocol/package.json',
    'packages/protocol/tsconfig.json',
    'packages/protocol/src',
    ...[
      'package.json',
      'tsconfig.json',
      'src/main.ts',
      'src/interactive.ts',
      'src/storage-demo.ts',
      'src/memory-demo.ts',
      'src/agent',
      'src/infrastructure',
      'src/app',
      'test',
    ].map((n) => 'apps/agent-server/' + n),
  ]) {
    cpSync(join(root, name), join(cwd, name), { recursive: true, filter: (p) => !p.endsWith('/web.ts') })
  }
  const file = join(cwd, 'apps/agent-server/package.json')
  const source = readFileSync(file, 'utf8')
  const pkg = JSON.parse(source)
  pkg.dependencies['@earendil-works/pi-ai'] = '0.0.1'
  writeFileSync(file, JSON.stringify(pkg))
  run(['install', '--frozen-lockfile'], false)
  writeFileSync(file, source)
  run(['install', '--frozen-lockfile'])
  run(['--filter', '@sr/agent-server', 'start'], false)
  run(['--filter', '@sr/protocol', 'build'])
  run(['--filter', '@sr/agent-server', 'typecheck'])
  run(['--filter', '@sr/agent-server', 'test'])
  // Prove the out-of-tree startup assertion detects a wrong build.
  const demo = join(cwd, 'apps/agent-server/dist/memory-demo.js')
  writeFileSync(demo, "console.log(JSON.stringify({app:'wrong-entry'}))")
  run(
    [
      '--dir',
      'apps/agent-server',
      'exec',
      'node',
      '--test',
      '--test-name-pattern=memory demo starts',
      'test/runtime.test.mjs',
    ],
    false,
  )
  assert.match(run(['--filter', '@sr/agent-server', 'demo:memory']), /"tokens":\[330,45,10\]/)
  assert.match(run(['--filter', '@sr/agent-server', 'demo:storage']), /"reopened":2/)
  writeFileSync(join(cwd, 'apps/agent-server/src/invalid.ts'), 'const bad:number="no"')
  run(['--filter', '@sr/agent-server', 'build'], false)
} finally {
  rmSync(cwd, { recursive: true, force: true })
}
