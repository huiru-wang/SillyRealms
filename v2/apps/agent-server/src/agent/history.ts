import { createHash } from 'node:crypto'
import type { Run, ContextWindow, CompactionEntry, MessageEntry } from './types.js'
import { byRun, type Store } from './store.js'
import { check } from './validate.js'

// A cursor belongs to a specific execution policy, not to a mutable Thread.
// Carry it along the committed branch until the policy or model changes.
export function readContext(store: Store, run: Run, limit: number, policy: string) {
  const { threadId, previousRunId: head } = run
  const { id, contextStrategy, nodes } = run.definition
  const withSummary = nodes.some((n) => n.type === 'summary' && n.enabled !== false)
  const identity = contextStrategy.compression === 'trim' ? run.definition : { id, contextStrategy }
  const key = createHash('sha256')
    .update(JSON.stringify([identity, run.model, policy]))
    .digest('hex')
  let window: ContextWindow | undefined
  let checkpoint: CompactionEntry | undefined
  const history: MessageEntry[][] = []
  if (!threadId || (!limit && !withSummary)) return { history, key, window, checkpoint, initial: [] }
  if (head) {
    const prior = store.db.window(head)
    if (prior?.key === key) window = prior
    if (window?.compactionId) {
      const entry = store.require('entries', window.compactionId)
      check(entry.type === 'compaction', 'invalid_window')
      checkpoint = entry
    }
  }
  if (!limit) return { history, key, window, checkpoint, initial: [] }
  const floor = window && store.db.boundary(window.firstKeptEntryId)
  check(!window || floor, 'invalid_window')
  if (floor) floor.retainedInputEntryId = window?.retainedInputEntryId
  // One metadata lookahead tells us whether to include the opening. No extra messages.
  const ids = store.branch(threadId, head, limit + 1, floor?.runId)
  const limited = ids.length > limit
  if (limited) ids.pop()
  if (floor && !limited) check(ids.at(-1) === floor.runId, 'invalid_window')
  ids.reverse()
  const messages = byRun(store.db.messages(ids, floor))
  for (const id of ids) {
    const group = messages.get(id)
    check(group?.length, 'invalid_history')
    history.push(group)
  }
  const initial = !limited && !floor ? store.require('threads', threadId).initialMessages : []
  return { history, key, window, checkpoint, initial }
}
