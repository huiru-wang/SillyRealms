import type { ServerResponse } from 'node:http'
import type { Store } from '../agent/store.js'
import { check } from '../agent/validate.js'
import { eventName } from '@sr/protocol'

export function subscribe(store: Store, res: ServerResponse, params: URLSearchParams, lastId?: string) {
  const threadId = params.get('threadId'),
    runId = params.get('runId')
  check(!!threadId !== !!runId, 'event_scope')
  if (threadId) store.require('threads', threadId)
  else store.require('runs', runId!)
  let after = Number(lastId ?? params.get('after') ?? 0)
  const high = store.db.lastEvent()?.offset ?? 0
  check(Number.isSafeInteger(after) && after >= 0 && after <= high, 'cursor_expired', 409)
  const filter = threadId ? { threadId } : { runId: runId! }
  res.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-cache, no-transform',
    'x-accel-buffering': 'no',
  })
  let ready = false,
    blocked = false,
    closed = false
  const write = (frame: string) => {
    blocked = !res.write(frame)
    if (blocked)
      res.once('drain', () => {
        blocked = false
        pull()
      })
  }
  function pull() {
    if (blocked || closed) return
    const events = store.db.list('events', filter, after, 128)
    for (const e of events) {
      if (!ready && e.offset > high) break
      after = e.offset
      write('id: ' + after + '\nevent: ' + eventName + '\ndata: ' + JSON.stringify(e) + '\n\n')
      if (blocked) return
    }
    if (events.length === 128 && after === events.at(-1)?.offset) {
      setImmediate(pull)
      return
    }
    if (!ready) {
      ready = true
      after = high
      write('event: stream.ready\ndata: ' + JSON.stringify({ through: high }) + '\n\n')
      setImmediate(pull)
    }
  }
  const unsubscribe = store.subscribe((e) => {
    if (e.offset > after && (threadId ? e.threadId === threadId : e.runId === runId)) pull()
  })
  const timer = setInterval(() => {
    if (!blocked) {
      pull()
      if (!blocked) write(': heartbeat\n\n')
    }
  }, 15000)
  res.once('close', () => {
    closed = true
    clearInterval(timer)
    unsubscribe()
  })
  pull()
}
