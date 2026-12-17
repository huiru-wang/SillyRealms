import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AgentRuntime } from '../agent/runtime.js'
import type { Store } from '../agent/store.js'
import type { ToolDefinition } from '../agent/types.js'
import type { catalog } from '../infrastructure/models.js'
import { validateAgent, validateModel, check, Fault, fields, key } from '../agent/validate.js'
import { Views } from './views.js'
import { subscribe } from './sse.js'
import { submit } from './receipts.js'

async function read(req: IncomingMessage) {
  check(req.headers['content-type']?.split(';')[0] === 'application/json', 'json_required', 415)
  let bytes = 0
  const chunks = []
  for await (const chunk of req) {
    bytes += chunk.length
    check(bytes <= 524288, 'payload_too_large', 413)
    chunks.push(chunk)
  }
  try {
    const data = JSON.parse(Buffer.concat(chunks).toString())
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw Error()
    return data
  } catch {
    throw new Fault('invalid_json')
  }
}
export type StaticFiles = (path: string, res: ServerResponse) => boolean
export function http(
  store: Store,
  runtime: AgentRuntime,
  models: ReturnType<typeof catalog>,
  tools: ToolDefinition[],
  web?: StaticFiles,
) {
  const views = new Views(store)
  let stopping = false
  const server = createServer(async (req, res) => {
    function send(body: unknown, status = 200) {
      res.writeHead(status, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
      })
      res.end(JSON.stringify(body))
    }
    try {
      check(!stopping, 'stopping', 503)
      const host = req.headers.host
      check(host && /^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host), 'local_only', 403)
      check(!req.headers.origin || req.headers.origin === 'http://' + host, 'origin', 403)
      const url = new URL(req.url!, 'http://' + host)
      const params = url.searchParams,
        path = url.pathname
      const get = req.method === 'GET',
        post = req.method === 'POST',
        put = req.method === 'PUT'
      if (get && path === '/health/ready') return send({ ready: true, pid: process.pid })
      if (!path.startsWith('/v1/')) {
        if (get && web?.(path, res)) return
        throw new Fault('not_found', 404)
      }
      const [resource, id, action, extra] = path.slice(4).split('/')
      check(extra === undefined, 'not_found', 404)
      if (id) key(id)
      const cursor = params.get('cursor'),
        limit = Number(params.get('limit') ?? 20)
      check(Number.isSafeInteger(limit) && limit > 0 && limit <= 100, 'limit')
      if (get && !id) {
        if (resource === 'events')
          return subscribe(store, res, params, req.headers['last-event-id'] as string | undefined)
        if (resource === 'credentials') return send(models.credentials)
        if (resource === 'models') return send(models.models)
        if (resource === 'tools') return send(tools.map(({ execute, ...info }) => info))
        if (resource === 'audit') {
          const after = Number(params.get('after') ?? 0)
          check(Number.isSafeInteger(after) && after >= 0, 'after')
          const runId = params.get('runId'),
            threadId = params.get('threadId')
          return send(
            store.db.list('events', runId ? { runId } : threadId ? { threadId } : {}, after, limit),
          )
        }
      }
      if (resource === 'agents' || resource === 'model-configs') {
        const table = resource === 'agents' ? 'agent_definitions' : 'model_configs'
        check(!action, 'not_found', 404)
        if (get)
          return send(
            id
              ? store.require(table, id)
              : views.page(resource, store.db.list(table).reverse(), cursor, limit),
          )
        check((post && !id) || (put && id), 'method', 405)
        const body = await read(req)
        const preview = post && params.get('validateOnly') === '1'
        fields(body, preview ? 'value' : 'value revision archived')
        check(!id || body.value?.id === id, 'id')
        check(body.archived === undefined || typeof body.archived === 'boolean', 'archived')
        check(!put || Number.isInteger(body.revision), 'revision')
        if (table === 'model_configs') {
          validateModel(body.value, preview)
          if (!body.archived && !preview) models.validate(body.value)
        } else {
          validateAgent(body.value)
          if (!body.archived)
            for (const name of body.value.tools)
              check(
                tools.some((t) => t.name === name),
                'unavailable_tool.' + name,
              )
        }
        if (preview) return send({ valid: true })
        return send(store.save(table, body.value, id ? body.revision : 0, body.archived), id ? 200 : 201)
      }
      if (resource === 'threads') {
        if (!id && get) return send(views.page(resource, views.threads(), cursor, limit))
        if (!id && post) {
          fields(await read(req), '')
          return send(store.createThread(), 201)
        }
        if (id && action === 'view' && get) return send(views.view(id, limit))
        if (id && action === 'history' && get) return send(views.history(id, cursor, limit))
        if (id && action === 'head' && post) {
          const b = await read(req)
          fields(b, 'expectedHead headRunId')
          check(b.headRunId === null || typeof b.headRunId === 'string', 'headRunId')
          return send(store.move(id, b.expectedHead, b.headRunId))
        }
      }
      if (resource === 'runs') {
        if (!id && post) return send(await submit(store, runtime, await read(req)), 202)
        if (id && get && !action) return send(views.detail(id, params.get('include') === 'diagnostics'))
        if (id && action === 'cancel' && post) {
          fields(await read(req), '')
          return send({ status: await runtime.cancel(id) })
        }
        if (!id && get) {
          const requestId = params.get('requestId')
          if (requestId) {
            const row = store.db.list('runs', { requestId })[0]
            check(row, 'request_not_found', 404)
            return send({ requestId, runId: row.id, status: row.status })
          }
          const threadId = params.get('threadId')
          const rows = store.db
            .list('runs', threadId ? { threadId } : {})
            .reverse()
            .map((r) => ({
              id: r.id,
              threadId: r.threadId,
              agentId: r.agentId,
              status: r.status,
              createdAt: r.createdAt,
              usage: r.usage,
            }))
          return send(views.page('runs/' + threadId, rows, cursor, limit))
        }
      }
      throw new Fault('not_found', 404)
    } catch (e) {
      if (res.headersSent) return res.destroy()
      if (e instanceof Fault) return send({ error: e.message }, e.status)
      send({ error: 'internal_error' }, 500)
    }
  })
  return {
    server,
    async close() {
      if (stopping) return
      stopping = true
      const closed = new Promise<void>((resolve) => server.close(() => resolve()))
      server.closeAllConnections()
      await runtime.stop()
      await closed
      store.db.close()
    },
  }
}
