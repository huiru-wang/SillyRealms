import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { Store, byRun } from '../agent/store.js'
import { createAgentRuntime } from '../agent/runtime.js'
import { textOf } from '../agent/context.js'
import type { ToolDefinition, ContextProvider } from '../agent/types.js'
import { SQLite } from '../infrastructure/sqlite.js'
import { catalog } from '../infrastructure/models.js'
import { render } from '../infrastructure/render.js'
import { localConfig, menu, lookup } from '../infrastructure/local.js'
import { http, type StaticFiles } from './http.js'

export function standalone(
  file: string,
  options: {
    seed?: boolean
    web?: StaticFiles
    delay?: number
    env?: NodeJS.ProcessEnv
    providers?: ContextProvider[]
  } = {},
) {
  const models = catalog(options.env ?? {}, options.delay)
  const store = new Store(new SQLite(file))
  const history: ToolDefinition = {
    name: 'search_history',
    label: '检索历史',
    description: '在本对话的已完成问答中检索短语',
    parameters: {
      type: 'object',
      properties: { query: { type: 'string', minLength: 1 } },
      required: ['query'],
      additionalProperties: false,
    },
    async execute(args, scope) {
      const matches: string[] = []
      let head = scope.previousRunId
      while (scope.threadId && head && matches.length < 10) {
        scope.signal.throwIfAborted()
        const ids = store.branch(scope.threadId, head, 33)
        head = ids.length > 32 ? ids.pop()! : null
        const grouped = byRun(store.db.messages(ids))
        for (const id of ids)
          for (const e of (grouped.get(id) ?? []).reverse()) {
            if (e.message.role !== 'user' && e.message.role !== 'assistant') continue
            const text = textOf(e.message)
            if (text.includes(String(args.query)) && matches.length < 10) matches.unshift(text)
          }
      }
      return { content: [{ type: 'text', text: JSON.stringify(matches) }], isError: false }
    },
  }
  const tools = [lookup((options.delay ?? 0) * 20), history]
  const runtime = createAgentRuntime({
    store,
    resolve: models.resolve,
    providers: options.providers,
    tools,
    render,
  })
  if (options.seed)
    store.transaction(() => {
      if (!store.db.read('agent_definitions', menu.id)) store.save('agent_definitions', menu)
      if (!store.db.read('model_configs', localConfig.id)) store.save('model_configs', localConfig)
    })
  return { ...http(store, runtime, models, tools, options.web), runtime, store }
}
export function listen(web?: StaticFiles) {
  const root = fileURLToPath(new URL('../../../../', import.meta.url))
  const dir = resolve(root, process.env.SR_V2_DATA || '.local/data')
  const port = Number(process.env.SR_V2_PORT ?? 5321)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('invalid_port')
  const app = standalone(resolve(dir, 'agent.sqlite'), {
    env: process.env,
    web,
    delay: 40,
    seed: process.env.SR_V2_DEMO === '1',
  })
  app.server.listen(port, '127.0.0.1', () => {
    console.log('SillyRealms · http://127.0.0.1:' + port)
  })
  for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, () => void app.close())
}
