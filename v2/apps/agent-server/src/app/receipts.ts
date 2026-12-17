import { createHash } from 'node:crypto'
import type { Receipt } from '@sr/protocol'
import type { AgentRequest } from '../agent/types.js'
import type { Store } from '../agent/store.js'
import type { AgentRuntime } from '../agent/runtime.js'
import { key, check } from '../agent/validate.js'

function digest(value: object) {
  const stable = JSON.stringify(value, (_, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)))
      : v,
  )
  return createHash('sha256').update(stable).digest('hex')
}
export async function submit(
  store: Store,
  runtime: AgentRuntime,
  body: AgentRequest & {
    requestId: string
    expectedHead?: string | null
    regenerateFrom?: string
  },
): Promise<Receipt> {
  const { requestId, expectedHead, regenerateFrom, ...request } = body
  key(requestId, 'requestId')
  check(!('submission' in body), 'unexpected_field.submission')
  const submission = { requestId, expectedHead, regenerateFrom, digest: digest(body) }
  // Runtime admits synchronously before its first await. A rejected admission has no row.
  const completion = runtime.run({ ...request, submission })
  const run = store.db.list('runs', { requestId })[0]
  if (!run || run.digest !== submission.digest) {
    await completion
    throw new Error('missing_receipt')
  }
  void completion.catch(() => console.error('run_commit_failed', run.id))
  return { requestId, runId: run.id, status: run.status }
}
