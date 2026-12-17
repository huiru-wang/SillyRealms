import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { SQLite } from '../dist/infrastructure/sqlite.js'
import { Store } from '../dist/agent/store.js'
import { recover } from '../dist/agent/lifecycle.js'

const runner = `
import {Store} from './dist/agent/store.js'
import {SQLite} from './dist/infrastructure/sqlite.js'
import {createAgentRuntime} from './dist/agent/runtime.js'
import {lookup,menu,localConfig,localBinding} from './dist/infrastructure/local.js'
const [file,point]=process.argv.slice(1)
const db=new SQLite(file)
const store=new Store(db)
const runtime=createAgentRuntime({store,agents:[menu],models:[localConfig],tools:[lookup()],resolve:async()=>localBinding()})
const t=store.createThread()
const die=()=>process.kill(process.pid,'SIGKILL')
const raw=db.write.bind(db)
db.write=(table,value)=>{
  raw(table,value)
  if(table==='events'&&value.type==='run.created'&&point==='before-commit')die()
}
store.subscribe(e=>{
  const tag=e.type+(e.type.startsWith('model.')?e.data.turnIndex:'')
  if(tag===point)die()
  if(e.type==='run.created' && point==='run.cancelling')void runtime.cancel(e.runId)
})
await runtime.run({threadId:t.id,agentId:'menu',modelConfigId:'local',input:'看看菜单'})
`
const dir = (t) => {
  const path = mkdtempSync(join(tmpdir(), 'sr-recovery-'))
  t.after(() => rmSync(path, { force: true, recursive: true }))
  return join(path, 'test.sqlite')
}
for (const [point, expected, tokens, usageStatus] of [
  ['before-commit', null],
  ['run.created', 'failed', 0, 'complete'],
  ['run.cancelling', 'cancelled', 0, 'complete'],
  ['model.started1', 'failed', null, 'unknown'],
  ['model.ended1', 'failed', 130, 'complete'],
  ['tool.started', 'failed', 130, 'partial'],
  ['tool.ended', 'failed', 130, 'complete'],
  ['model.started2', 'failed', 130, 'partial'],
  ['model.ended2', 'failed', 330, 'complete'],
  ['run.completed', 'completed', 330, 'complete'],
])
  test('forced interruption at ' + point, (t) => {
    const path = dir(t)
    const p = spawnSync(process.execPath, ['--input-type=module', '-e', runner, path, point], {
      cwd: fileURLToPath(new URL('../', import.meta.url)),
      timeout: 10000,
      encoding: 'utf8',
    })
    assert.equal(p.signal, 'SIGKILL', p.stderr)
    const s = new Store(new SQLite(path))
    t.after(() => s.db.close())
    const events = s.db.list('events').length
    recover(s)
    const committed = s.db.list('events').length
    recover(s)
    assert.equal(s.db.list('events').length, committed)
    const [thread] = s.db.list('threads')
    assert.equal(s.active(thread.id), undefined)
    const [run] = s.db.list('runs')
    if (!expected) {
      assert.equal(run, undefined)
      return
    }
    assert.equal(run.status, expected)
    assert.equal(run.usage?.totalTokens ?? null, tokens)
    assert.equal(s.record(run.id).usageStatus, usageStatus)
    assert.equal(thread.headRunId, expected === 'completed' ? run.id : null)
    assert.equal(s.db.list('events').filter((e) => e.type === 'run.' + expected).length, 1)
    assert.equal(
      s.db
        .list('events')
        .slice(events)
        .filter((e) => e.type.endsWith('.started')).length,
      0,
    )
  })
test('unknown database is rejected without writing', (t) => {
  const path = dir(t)
  const db = new DatabaseSync(path)
  db.exec('PRAGMA user_version=999')
  db.close()
  assert.throws(() => new SQLite(path), /unknown_schema_version/)
  const reopened = new DatabaseSync(path)
  assert.equal(reopened.prepare('PRAGMA user_version').get().user_version, 999)
  reopened.close()
})

test('interruption after a charged summary leaves head intact and recovers its usage once', (t) => {
  const path = dir(t)
  const script = `
import {Store} from './dist/agent/store.js'
import {SQLite} from './dist/infrastructure/sqlite.js'
import {createAgentRuntime} from './dist/agent/runtime.js'
import {menu,localConfig,localBinding} from './dist/infrastructure/local.js'
const store=new Store(new SQLite(process.argv[1]))
const runtime=createAgentRuntime({store,models:[localConfig],resolve:async()=>({
  ...localBinding(), count:ms=>ms.some(m=>m.role==='assistant')?120:10
})})
const definition={...menu,tools:[],nodes:[{type:'summary',id:'s'},menu.nodes[1],menu.nodes[2]],
  contextStrategy:{compression:'rolling_summary',maxInputTokens:100}}
const {id:threadId}=store.createThread()
const request={threadId,definition,modelConfigId:'local'}
await runtime.run({...request,input:'A'})
store.subscribe(e=>{if(e.type==='summary.ended')process.kill(process.pid,'SIGKILL')})
await runtime.run({...request,input:'B'})
`
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', script, path], {
    cwd: fileURLToPath(new URL('../', import.meta.url)),
    timeout: 10000,
    encoding: 'utf8',
  })
  assert.equal(child.signal, 'SIGKILL', child.stderr)
  for (let i = 0; i < 2; i++) {
    const store = new Store(new SQLite(path))
    try {
      recover(store)
      const [first, second] = store.db.list('runs')
      assert.equal(store.require('threads', first.threadId).headRunId, first.id)
      assert.equal(second.status, 'failed')
      assert.equal(second.error, 'interrupted')
      assert.equal(second.usage.totalTokens, 10)
      assert.equal(store.record(second.id).usageStatus, 'complete')
      assert.equal(second.window, undefined)
      assert.deepEqual(
        store.db
          .list('events', { runId: second.id })
          .filter((e) => e.type.endsWith('.started'))
          .map((e) => e.type),
        ['summary.started'],
      )
    } finally {
      store.db.close()
    }
  }
})
